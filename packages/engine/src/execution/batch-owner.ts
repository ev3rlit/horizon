import { checkTree, freeze, sameData } from '../declarations.js'
import { asIssue, err, readIssue, type Result } from '../result.js'
import { detach, take, type BatchPlan } from './batch-plan.js'
import { reject } from './schema.js'
import { checkCounter, type stateSchema } from './snapshot.js'
import type {
  Dispatch,
  ExecutionRequest,
  ExecutionSnapshot,
  Names,
  Prepared,
  Report,
  Stamp,
} from './types.js'
import type { ExecutionData, ExecutionStep, ExecutionValue } from './batch-types.js'

export type Computation = Result<Names<ExecutionValue>>

/** The only representation accepted across a computation boundary. */
export function checkValues(values: Names<ExecutionValue>, budget: number) {
  if (
    !values ||
    typeof values !== 'object' ||
    Array.isArray(values) ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(values))
  )
    reject('workerProtocol')
  const transfers: ArrayBuffer[] = []
  let bytes = 0
  for (const [name, value] of Object.entries(values)) {
    if (name === '__proto__') reject('workerProtocol')
    if (value instanceof Float32Array) {
      if (
        !(value.buffer instanceof ArrayBuffer) ||
        value.byteOffset !== 0 ||
        value.byteLength !== value.buffer.byteLength ||
        transfers.includes(value.buffer) ||
        !value.every(Number.isFinite)
      )
        reject('workerProtocol')
      transfers.push(value.buffer)
      bytes += value.byteLength
    } else {
      checkTree(value)
      bytes += new TextEncoder().encode(JSON.stringify(value)).byteLength
    }
    if (bytes > budget) reject('workerCapacity')
  }
  return transfers
}

export function verify(plan: BatchPlan, index: number, step: ExecutionStep, result: Computation) {
  if (!result || typeof result.ok !== 'boolean' || Object.keys(result).length !== 2)
    reject('workerProtocol')
  if (!result.ok) {
    readIssue(result.error)
    return []
  }
  const transfers = checkValues(result.value, plan.budgets[index].replyBytes)
  take(plan.adapter.validateResult(step, result.value))
  return transfers
}

export function compute(plan: BatchPlan, index: number, step: ExecutionStep) {
  let result: Computation
  try {
    result = plan.adapter.compute(step)
  } catch (error) {
    result = err(asIssue(error, 'effect', 'execution.host'))
  }
  const transfers = verify(plan, index, step, result)
  return { result, transfers }
}

export function candidate(
  plan: BatchPlan,
  index: number,
  job: Pick<Dispatch, 'seq' | 'ticket'>,
  producer: number,
): ExecutionStep {
  const node = plan.nodes[producer]
  return Object.freeze({
    path: node.path,
    work: node.unit.work,
    config: plan.source.sessions[index].config,
    seq: job.seq,
    at: job.ticket.at,
    inputs: Object.freeze({}),
  })
}

export function checkSnapshot(plan: BatchPlan, snapshot: ExecutionSnapshot, lastSeq: number) {
  const state = snapshot.state as ReturnType<typeof stateSchema.parse>
  const lane = state.clocks[0]
  if (
    snapshot.version !== 1 ||
    state.clocks.length !== 1 ||
    lane.clock !== plan.clock ||
    Object.keys(state.sources).length ||
    (lastSeq === 0 && (state.stopped || lane.request !== null || lane.position !== -1)) ||
    lane.counters.length !== plan.nodes.length ||
    lane.history.length !== plan.graph.ports.length ||
    state.paused.length ||
    !lane.done ||
    (lane.request?.seq ?? 0) !== lastSeq ||
    lane.counters[0].run !== lastSeq ||
    lane.request?.inputs.length ||
    Object.keys(lane.request?.cuts ?? {}).length ||
    lane.request?.channel !== undefined ||
    lane.request?.maxTurns !== undefined
  )
    reject('snapshot', ['resume'])
  if (
    lane.request &&
    (lane.request.through !== lane.position ||
      !sameData(lane.request.scope, snapshot.scope) ||
      lane.request.clock !== plan.clock)
  )
    reject('snapshot', ['resume'])
  let terminal = false
  for (const [i, node] of plan.nodes.entries()) {
    checkCounter(lane, i, node.rate, state.stopped)
    const { run, last } = lane.counters[i]
    if (state.stopped && run === lastSeq - 1) terminal = true
    if (run !== lastSeq - Number(terminal) || (!terminal && last !== lane.position))
      reject('snapshot', ['resume'])
    for (const { name, slot } of node.outputs.values()) {
      const expected = run
        ? [
            {
              scope: snapshot.scope,
              clock: plan.clock,
              source: [...node.path, name],
              at: last,
              revision: run,
            },
          ]
        : []
      if (!sameData(lane.history[slot], expected)) reject('snapshot', ['resume'])
    }
  }
  return state.stopped ? null : lane.counters[0].due
}

export type LocalOwner = ReturnType<typeof openOwner>
export function openOwner(plan: BatchPlan, index: number, targets: Map<string, number>, split: boolean) {
  const { adapter, nodes, clock } = plan
  const { scope, config } = plan.source.sessions[index]
  const prior = plan.resume?.sessions[index]
  const staged = new Map<string, { stamp: Stamp; value: ExecutionValue }>()
  let outputs: ExecutionData[] = []
  let waiting: Dispatch | undefined, second: Computation | undefined
  let lastSeq = prior?.lastSeq ?? 0
  function clear() {
    waiting = undefined
    second = undefined
    staged.clear()
  }

  function finish(job: Dispatch, computed: Computation): Prepared {
    const { ticket, work } = job
    const result = adapter.prepare(job, computed)
    if (result.status === 'failed') return result
    const contract = adapter.work[work]
    const names = Object.keys(contract.outputs).sort()
    if (
      result.status !== 'ready' ||
      (result.stop !== undefined && result.stop !== true) ||
      !Array.isArray(result.outputs) ||
      (result.outputs.length && !contract.effects.includes('publish')) ||
      !sameData(Object.keys(result.values).sort(), names)
    )
      reject('prepared', [...ticket.path])
    checkValues(result.values, plan.budgets[index].replyBytes)
    if (result.outputs.length) {
      const data = detach(result.outputs)
      if (new TextEncoder().encode(JSON.stringify(data)).byteLength > plan.budgets[index].replyBytes)
        reject('workerCapacity', [...ticket.path])
      outputs.push(...data)
    }
    const stamps = names.map((name) => {
      const stamp = freeze({
        scope,
        source: [...ticket.path, name],
        at: ticket.at,
        clock,
        revision: ticket.run,
      })
      staged.set(JSON.stringify(stamp.source), { stamp, value: result.values[name] })
      return stamp
    })
    return { status: 'ready', outputs: stamps, ...(result.stop && { stop: true }) }
  }

  const live = take(
    plan.plan.open(
      {
        scope,
        sources: {},
        initial: {},
        authorize(path, work) {
          const answer = adapter.authorize(scope, path, work)
          if (!answer.ok) return answer
          for (const name of work.writes) {
            const target = answer.value[name]
            if (targets.has(target) && targets.get(target) !== index)
              reject('writeConflict', ['sessions', index, ...path], { target })
            targets.set(target, index)
          }
          return answer
        },
        prepare(job) {
          const { ticket, seq, work } = job
          if (split && sameData(ticket.path, nodes[0].path)) {
            waiting = job
            return { status: 'pending' }
          }
          if (split && sameData(ticket.path, nodes[1].path)) {
            if (
              !waiting ||
              !second ||
              waiting.seq !== seq ||
              !sameData({ ...waiting.ticket, path: ticket.path }, ticket) ||
              Object.keys(job.reads).length
            )
              reject('staleCompletion')
            return finish(job, second)
          }
          const inputs = Object.fromEntries(
            Object.entries(job.reads).map(([name, read]) => {
              const stamp = read as Stamp
              const found = staged.get(JSON.stringify(stamp.source))
              if (!found || !sameData(found.stamp, stamp)) reject('selection', [...ticket.path, name])
              return [name, found.value]
            }),
          )
          const step = Object.freeze({
            work,
            path: ticket.path,
            config,
            seq,
            at: ticket.at,
            inputs: Object.freeze(inputs),
          })
          return finish(job, compute(plan, index, step).result)
        },
        commit() {
          clear()
          return { status: 'committed', warnings: [] }
        },
        discard() {
          clear()
          outputs = []
        },
      },
      prior?.snapshot,
    ),
  )
  if (prior) {
    try {
      checkSnapshot(plan, prior.snapshot, prior.lastSeq)
    } catch (error) {
      live.dispose()
      throw error
    }
  }
  function settle(report: Report) {
    const receipt = report.notices[0]?.receipt
    if (!receipt || report.pending.length || report.waiting.length) reject('workerProtocol')
    if (receipt.status === 'committed') lastSeq++
    const next = receipt.status === 'failed' && !receipt.retry ? null : take(live.nextDue(clock))
    return { row: { scope, report, outputs }, next, lastSeq }
  }
  function begin(input: ExecutionRequest) {
    outputs = []
    return take(live.advance(input))
  }
  return {
    dispose: live.dispose,
    next: () => take(live.nextDue(clock)),
    save: () => ({ scope, config, lastSeq, snapshot: take(live.snapshot()) }),
    run: (input: ExecutionRequest) => settle(begin(input)),
    suspend(input: ExecutionRequest) {
      const report = begin(input)
      if (!waiting || !sameData(report.pending, [waiting.ticket])) reject('staleCompletion')
      return waiting
    },
    complete(job: Dispatch, first: Computation, b: Computation) {
      if (job !== waiting) reject('staleCompletion')
      second = b
      // Only A crosses the asynchronous boundary. The lane itself dispatches B and C.
      let prepared: Prepared
      try {
        prepared = finish(job, first)
      } catch (error) {
        prepared = { status: 'failed', error: asIssue(error, 'effect', 'execution.host'), retry: false }
      }
      return settle(take(live.complete({ ticket: job.ticket, result: prepared })))
    },
  }
}
export type Outcome = ReturnType<LocalOwner['run']>

export function openOwners(
  plan: BatchPlan,
  indices: number[],
  split: boolean,
  targets = new Map<string, number>(),
) {
  const owners = new Map<number, LocalOwner>()
  try {
    for (const index of indices) owners.set(index, openOwner(plan, index, targets, split))
    return owners
  } catch (error) {
    for (const owner of owners.values()) owner.dispose()
    throw error
  }
}
