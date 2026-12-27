import { advanceFrequency } from '../chrono/frequency.js'
import { freeze, sameData } from '../declarations.js'
import { asIssue, type EngineIssue, readIssue } from '../result.js'
import { get, reject, stampSchema } from './schema.js'
import type { Graph, Node, Port } from './link.js'
import type {
  Bindings,
  Dispatch,
  ExecutionRequest,
  Notice,
  Prepared,
  Receipt,
  Refusal,
  Report,
  Selection,
  Stamp,
  Ticket,
  Turn,
} from './types.js'

type Counter = { run: number; last: number; due: number; phase: number }
export type ClockState = {
  clock: string
  request: ExecutionRequest | null
  done: boolean
  position: number
  counters: Counter[]
  history: Stamp[][]
}
export function freshClock(graph: Graph, clock: string): ClockState {
  return {
    clock,
    request: null,
    done: true,
    position: -1,
    history: graph.ports.map(() => []),
    counters: graph.clocks.get(clock)!.map((n) => {
      const counter = { run: 0, last: -1, due: 0, phase: n.rate?.bias ?? 0 }
      if (n.rate) advanceFrequency(counter, n.rate)
      return counter
    }),
  }
}

export type Candidate = {
  at: number
  jobs: Dispatch[]
  outputs: Stamp[]
  additions: Map<number, Stamp[]>
  runs: number[]
  index: number
  causes: (Stamp | undefined)[]
  causeIndex: number
  pending?: Ticket
  stop: boolean
  budget: number
}
export type Lane = {
  nodes: Node[]
  state: ClockState
  attempt: number
  active?: Candidate
  blocked: boolean
  retry?: Turn
  mapped: Set<Port>
  windows: Map<number, number[]>
  strict: Set<number>
}
export function createLane(nodes: Node[], state: ClockState): Lane {
  const mapped = new Set<Port>(),
    windows = new Map<number, number[]>(),
    strict = new Set<number>()
  nodes.forEach((node, i) => {
    for (const { port, read } of node.reads) {
      if (read.map) mapped.add(port)
      if (read.mode === 'before') strict.add(port.slot)
      if (read.mode === 'windowOf') {
        const users = windows.get(port.slot) ?? []
        users.push(i)
        windows.set(port.slot, users)
      }
    }
  })
  return { nodes, state, attempt: 1, blocked: false, mapped, windows, strict }
}

function checkOrder(previous: Stamp | undefined, next: Stamp) {
  if (!previous) return
  if (previous.revision >= next.revision || previous.at > next.at) reject('revision', [...next.source])
}

/** Validate the entire batch before making any input visible, including across clocks. */
export function accept(lane: Lane, graph: Graph, bindings: Bindings, request: ExecutionRequest) {
  const { state, mapped } = lane
  const prior = state.request
  if (prior) {
    if (prior.seq === request.seq) {
      if (!sameData(prior, request)) reject('request')
      return
    }
    if (!state.done) reject('pending')
    if (prior.seq > request.seq || prior.through > request.through) reject('request')
  }
  for (const port of mapped) {
    const cut = get(request.cuts, port.name)
    if (!cut || !sameData(cut.scope, bindings.sources[port.name].scope))
      reject('clock', ['cuts', port.name])
  }
  for (const name of Object.keys(request.cuts)) {
    const port = graph.sources.get(name)
    if (!port || !mapped.has(port)) reject('clock', ['cuts', name])
  }
  const pending = new Map<number, Stamp[]>()
  const sorted = [...request.inputs].sort((a, b) => a.at - b.at || a.revision - b.revision)
  for (const input of sorted) {
    let matched = false
    for (const [name, port] of graph.sources) {
      const source = bindings.sources[name]
      if (
        input.clock !== port.clock ||
        !sameData(input.source, source.source) ||
        !sameData(input.scope, source.scope)
      )
        continue
      matched = true
      if (port.clock === request.clock) {
        if (input.at > request.through) reject('clock', ['inputs', name])
      } else {
        const cut = get(request.cuts, name)
        if (!cut || input.at > cut.through || input.revision > cut.revision)
          reject('clock', ['cuts', name])
      }
      const history = state.history[port.slot]
      const fresh = pending.get(port.slot) ?? []
      const previous = fresh.at(-1) ?? history.at(-1)
      if (
        previous &&
        previous.revision >= input.revision &&
        (sameData(previous, input) ||
          history.some((s) => sameData(s, input)) ||
          fresh.some((s) => sameData(s, input)))
      )
        continue
      if (input.clock === request.clock && prior && input.at <= prior.through)
        reject('lateInput', ['inputs', name])
      checkOrder(previous, input)
      fresh.push(input)
      pending.set(port.slot, fresh)
    }
    if (!matched) reject('source', ['inputs', ...input.source])
  }
  for (const port of mapped) {
    const cut = request.cuts[port.name]
    const history = state.history[port.slot]
    if (history.length && (history[0].revision > cut.revision || history[0].at > cut.through))
      reject('historyLost', ['cuts', port.name])
  }
  for (const [slot, entries] of pending) state.history[slot] = state.history[slot].concat(entries)
  state.request = request
  state.done = false
}

// Keep a predecessor for strict reads at the same instant and all open windows.
// Future inputs of a budget-limited request must remain in the checkpoint.
function prune(lane: Lane) {
  const { history, counters } = lane.state
  function trim(items: Stamp[], slot: number) {
    if (items.length < 2) return
    const users = lane.windows.get(slot)
    let last = Infinity
    if (users) for (const i of users) last = Math.min(last, Math.max(0, counters[i].last))
    if (users) {
      const first = Math.min(upper(items, last), items.length - 1)
      if (first > 0) history[slot] = items.slice(first)
      return
    }
    const latest = items.at(-1)!
    const previous = lane.strict.has(slot) ? items[upper(items, latest.at - 1) - 1] : undefined
    history[slot] = previous ? [previous, latest] : [latest]
  }
  if (lane.state.done) history.forEach(trim)
  else {
    // Only local outputs are bounded by the committed cursor. External sources
    // can already contain later inputs or hold a cut from a different clock.
    for (const node of lane.nodes)
      for (const { slot } of node.outputs.values()) trim(history[slot], slot)
  }
}

function upper(items: Stamp[], at: number) {
  let i = 0,
    j = items.length
  while (i < j) {
    const m = (i + j) >>> 1
    if (items[m].at <= at) i = m + 1
    else j = m
  }
  return i
}
export function nextDeadline(lane: Lane) {
  const { state, nodes } = lane
  const request = state.done ? null : state.request
  let at = Infinity,
    owner = 0
  for (const [i, node] of nodes.entries()) {
    let due = Infinity
    if (node.rate) due = state.counters[i].due
    else if (node.cause && !node.cause.producer) {
      const history = state.history[node.cause.slot]
      due = history[upper(history, state.position)]?.at ?? Infinity
    } else if (
      request &&
      node.unit.when.kind === 'request' &&
      node.unit.when.channel === request.channel
    )
      due = request.through
    if (due < at) {
      at = due
      owner = i
    }
  }
  return Number.isFinite(at) ? { at, path: nodes[owner].path } : undefined
}

function causes(lane: Lane, node: Node, c: Candidate): (Stamp | undefined)[] {
  if (node.rate) return lane.state.counters[c.index].due === c.at ? [undefined] : []
  if (node.cause) {
    if (node.cause.producer) return c.additions.get(node.cause.slot) ?? []
    if (lane.state.position >= c.at) return []
    const series = lane.state.history[node.cause.slot]
    return series.slice(upper(series, c.at - 1), upper(series, c.at))
  }
  const t = node.unit.when,
    q = lane.state.request!
  return t.kind === 'request' && t.channel === q.channel && c.at === q.through ? [undefined] : []
}

function select(lane: Lane, node: Node, c: Candidate) {
  // Accepted inputs, restored history and staged stamps are already immutable.
  // Freeze only the new selection containers before handing them to the host.
  const { request, history, counters } = lane.state
  const reads: [string, Selection][] = []
  for (const { name, port, read } of node.reads) {
    const cut = read.map ? request!.cuts[port.name] : undefined
    const at = cut?.through ?? c.at
    const series = history[port.slot]
    const staged = c.additions.get(port.slot)
    if (read.mode === 'windowOf') {
      const since = Math.max(0, counters[c.index].last)
      const events = series.slice(upper(series, since), upper(series, at))
      reads.push([name, Object.freeze(staged ? events.concat(staged) : events)])
      continue
    }
    const strict = read.mode === 'before'
    let found: Stamp | undefined = strict ? undefined : staged?.at(-1)
    if (!found) {
      let end = upper(series, strict ? at - 1 : at)
      while (cut && end && series[end - 1].revision > cut.revision) end--
      if (end) found = series[end - 1]
    }
    if (read.mode === 'same' && found?.at !== at) reject('missing', [...node.path, name])
    if (found) reads.push([name, found])
    else if (read.initial) reads.push([name, Object.freeze({ initial: read.initial })])
    else return
  }
  return Object.freeze(Object.fromEntries(reads))
}

function stage(node: Node, c: Candidate, state: ClockState, result: Prepared): Refusal | undefined {
  if (result.status === 'failed') return refusal(result)
  if (
    result.status !== 'ready' ||
    !Array.isArray(result.outputs) ||
    (result.stop !== undefined && result.stop !== true)
  )
    reject('prepared', node.origin)
  const job = c.jobs.at(-1)!
  for (const raw of result.outputs) {
    const stamp = stampSchema.parse(raw)
    Object.freeze(stamp.scope)
    Object.freeze(stamp.source)
    Object.freeze(stamp)
    const port = node.outputs.get(stamp.source.at(-1)!)
    if (
      !port ||
      !sameData(stamp.source, [...node.path, port.name]) ||
      !sameData(job.ticket.scope, stamp.scope) ||
      stamp.clock !== state.clock ||
      stamp.at !== c.at
    )
      reject('output', node.origin)
    const staged = c.additions.get(port.slot) ?? []
    checkOrder(staged.at(-1) ?? state.history[port.slot].at(-1), stamp)
    staged.push(stamp)
    c.outputs.push(stamp)
    c.additions.set(port.slot, staged)
  }
  if (result.stop) c.stop = true
}

function refusal(result: Refusal): Refusal {
  return { status: 'failed', error: readIssue(result.error), retry: result.retry === true }
}
function failure(error: EngineIssue): Refusal {
  return { status: 'failed', error, retry: false }
}
export function discard(lane: Lane, bindings: Bindings) {
  const c = lane.active
  lane.active = undefined
  if (c?.jobs.length) bindings.discard(turnOf(c))
}
function turnOf(candidate: Candidate): Turn {
  const jobs = candidate.jobs
  if (!jobs.length) reject('emptyTurn')
  return Object.freeze(jobs as [Dispatch, ...Dispatch[]])
}
function abort(lane: Lane, bindings: Bindings, receipt: Refusal, notices: Notice[]) {
  const turn = turnOf(lane.active!)
  try {
    discard(lane, bindings)
  } catch (e) {
    receipt = failure(asIssue(e, 'effect', 'execution.discard'))
  }
  lane.blocked = !receipt.retry
  if (receipt.retry && turn.length >= (lane.retry?.length ?? 0)) lane.retry = turn
  lane.attempt++
  notices.push(freeze({ turn, receipt, outputs: [] } as const))
}

function install(lane: Lane, c: Candidate) {
  const { state, nodes } = lane
  for (const [slot, entries] of c.additions) {
    for (const stamp of entries) state.history[slot].push(stamp)
  }
  for (const [index, count] of c.runs.entries()) {
    if (!count) continue
    const cursor = state.counters[index]
    cursor.run += count
    cursor.last = c.at
    const rate = nodes[index].rate
    if (rate) advanceFrequency(cursor, rate)
  }
  state.position = c.at
  lane.attempt = 1
  lane.retry = undefined
  lane.active = undefined
}

/** Progress one clock. Pending jobs retain their exact candidate until complete(). */
export function progress(
  lane: Lane,
  bindings: Bindings,
  budget: number,
  isClosed: () => boolean,
  completed?: Prepared,
): Report {
  const { state, nodes } = lane
  const request = state.request!
  const notices: Notice[] = []
  const waiting: Report['waiting'][number][] = []
  const pending: Ticket[] = []
  let stopped = false
  outer: while (!state.done && !isClosed()) {
    if (!lane.active) {
      const due = nextDeadline(lane)
      if (!due || due.at > request.through) {
        state.done = true
        break
      }
      if (!budget) {
        if (notices.length) prune(lane)
        waiting.push({ ...due, reason: 'budget' })
        break
      }
      lane.active = {
        at: due.at,
        index: 0,
        outputs: [],
        jobs: [],
        runs: nodes.map(() => 0),
        additions: new Map(),
        causes: [],
        causeIndex: 0,
        stop: false,
        budget,
      }
    }
    const c = lane.active
    if (c.pending && completed === undefined) {
      pending.push(c.pending)
      break
    }
    try {
      if (c.pending) {
        c.pending = undefined
        const failed = stage(nodes[c.index], c, state, completed!)
        completed = undefined
        if (failed) {
          abort(lane, bindings, failed, notices)
          break
        }
      }
      while (c.index < nodes.length && !c.stop) {
        const node = nodes[c.index]
        if (!c.causeIndex) c.causes = causes(lane, node, c)
        if (c.causeIndex === c.causes.length) {
          c.index++
          c.causeIndex = 0
          continue
        }
        const cause = c.causes[c.causeIndex++]
        const reads = select(lane, node, c)
        if (!reads) {
          waiting.push({ path: node.path, at: c.at, reason: 'input' })
          // A pulse can take a fresh cut next time. It has no ticket yet and
          // must not discard or mask the other jobs due at this instant.
          if (node.unit.when.kind === 'request') continue
          discard(lane, bindings)
          lane.attempt++
          break outer
        }
        const ticket = Object.freeze({
          scope: bindings.scope,
          clock: state.clock,
          at: c.at,
          path: node.path,
          run: state.counters[c.index].run + ++c.runs[c.index],
          attempt: lane.attempt,
        })
        const job = Object.freeze({
          ticket,
          seq: request.seq,
          work: node.unit.work,
          reason: node.unit.when.kind,
          reads,
          ...(cause && { cause }),
        })
        const pinned = lane.retry?.[c.jobs.length]
        if (
          pinned &&
          (pinned.work !== job.work ||
            !sameData(pinned.ticket.path, job.ticket.path) ||
            pinned.ticket.run !== job.ticket.run ||
            !sameData(pinned.reads, reads) ||
            !sameData(pinned.cause, job.cause))
        )
          reject('selection', [...node.path])
        c.jobs.push(job)
        const result = bindings.prepare(job)
        if (isClosed()) break outer
        if (result.status === 'pending') {
          pending.push((c.pending = ticket))
          break outer
        }
        const failed = stage(node, c, state, result)
        if (failed) {
          abort(lane, bindings, failed, notices)
          break outer
        }
      }
      if (lane.retry && c.jobs.length < lane.retry.length) reject('selection')
      if (!c.jobs.length) {
        // Only unfired requests were due. No turn or budget was consumed.
        lane.active = undefined
        state.done = true
        break
      }
      const turn = turnOf(c)
      const result = bindings.commit(turn)
      if (result.status === 'failed') {
        abort(lane, bindings, refusal(result), notices)
        break
      }
      if (result.status !== 'committed') reject('receipt')
      // Once the owner has installed a result, even malformed diagnostic
      // metadata must not cause the job to be retried or discarded.
      let warnings: EngineIssue[]
      try {
        warnings = result.warnings.map(readIssue)
      } catch (error) {
        warnings = [asIssue(error, 'effect', 'execution.warning')]
      }
      const receipt: Receipt = Object.freeze({ status: 'committed', warnings: freeze(warnings) })
      install(lane, c)
      notices.push(Object.freeze({ turn, receipt, outputs: Object.freeze(c.outputs) }))
      budget--
      stopped = c.stop
      if (stopped || c.at === request.through) state.done = true
    } catch (e) {
      if (!c.jobs.length) {
        lane.active = undefined
        throw e
      }
      abort(lane, bindings, failure(asIssue(e, 'effect', 'execution.host')), notices)
      break
    }
  }
  if (state.done) {
    if (!stopped) state.position = request.through
    prune(lane)
  }
  return Object.freeze({
    notices: Object.freeze(notices),
    pending: Object.freeze(pending),
    waiting: freeze(waiting),
    stopped,
  })
}
