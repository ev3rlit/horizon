/**
 * Maintain independent arena simulations in process or on persistent Node workers.
 * @module
 */
import { freeze, walkData } from '../declarations.js'
import type { Config, Frame, Joint, Seat, Token } from './driver.js'
import { openLane, type Lane } from './pool-lane.js'
import { rolloutPolicies, type PoolPolicy } from './pool-policy.js'
import type { Command, Journal, PoolCommand, PoolRow, Reply, ResultRow, Work } from './pool-resident.js'

export type { PoolCommand, PoolRow } from './pool-resident.js'
export type { PoolPolicy, PoolInput } from './pool-policy.js'

type Options = { capacity: number; workers?: number; maxPending?: number; checkpointEvery?: number }
type State = {
  world: string
  generation: number
  epoch?: number
  journal?: Journal
  last?: Token
  seed?: number
  isolated?: { seed: number; episode: number }
}
type Pending = {
  enqueued: number
  command: Command
  signal?: AbortSignal
  resolve: (reply: ResultRow) => void
}
let nextPool = 0

function count(value: number, min: number, max: number) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new RangeError('simulation.capacity')
  return value
}

/** Allocate a bounded adaptive pool. Omit workers for serial operation. */
export function simulationPool(options: Options) {
  const capacity = count(options.capacity, 1, 4096)
  const workers = count(options.workers ?? 0, 0, 16)
  const maxPending = count(options.maxPending ?? capacity, 1, 4096)
  const checkpointEvery = count(options.checkpointEvery ?? 32, 1, 256)
  const prefix = 'pool' + ++nextPool + '_'
  const states: State[] = Array.from({ length: capacity }, (_, slot) => ({
    world: prefix + slot,
    generation: 0,
  }))
  const lanes = new Map<number, Lane>()
  const retired = new Set<Promise<void>>()
  const busy = new Set<number>()
  const queue: Pending[] = []
  const threads = new Map<number, number>()
  let epoch = 0,
    request = 0,
    peak = 0,
    borrowed = 0,
    reused = 0,
    recovered = 0,
    discarded = 0,
    cancelled = 0,
    copyMs = 0,
    queueMs = 0,
    computeMs = 0,
    messages = 0,
    barriers = 0
  let draining: Promise<void> | undefined
  let closing: Promise<void> | undefined

  function lane(index: number) {
    let current = lanes.get(index)
    if (!current) {
      const term = ++epoch
      current = openLane(index, term, workers === 0, (pending) => {
        if (lanes.get(index)?.epoch === term) lanes.delete(index)
        retired.add(pending)
        void pending.then(() => retired.delete(pending))
      })
      lanes.set(index, current)
    }
    return current
  }
  function failed(slot: number, error: string): PoolRow {
    const last = states[slot].last
    return { slot, ok: false, error, ...(last && { last }) }
  }
  function clear(state: State, isolate?: State['isolated']) {
    state.journal = undefined
    state.epoch = undefined
    state.isolated = isolate
    if (!isolate) {
      state.last = undefined
      state.seed = undefined
    }
  }

  function accept(command: Command, owner: Lane, reply: Reply | undefined): ResultRow {
    const { slot } = command,
      state = states[slot]
    if (command.kind === 'release') {
      clear(state)
      return { slot, ok: true, value: undefined }
    }
    if (reply?.recovered) {
      recovered++
      state.generation = reply.recovered.generation
      state.last = freeze(reply.recovered)
      state.epoch = owner.epoch
    }
    if (!reply || reply.isolate) {
      // The last published token is evidence, never a fabricated transition.
      // An unacknowledged write may have committed. Do not replay it.
      if (!reply && command.kind === 'observe') return failed(slot, 'simulation.interrupted')
      discarded++
      state.generation++
      const lost =
        command.kind === 'reset'
          ? {
              seed: command.config.seed,
              episode: command.config.episode ?? (state.last?.episode ?? 0) + 1,
            }
          : { seed: state.seed!, episode: state.last!.episode }
      clear(state, lost)
      return failed(slot, reply && !reply.row.ok ? reply.row.error : 'simulation.uncertain')
    }
    const { row } = reply
    if (!row.ok) return failed(slot, row.error)
    const frame = freeze(row.value!)
    if (command.kind === 'reset') state.seed = command.config.seed
    if (reply.saved) state.journal = { saved: reply.saved, frame, steps: [] }
    else if (command.kind === 'step') state.journal!.steps.push({ actions: command.actions, frame })
    if (command.kind === 'step') reused++
    state.isolated = undefined
    state.generation = frame.token.generation
    state.epoch = owner.epoch
    state.last = frame.token
    return row
  }

  function finish(job: Pending, row: ResultRow) {
    busy.delete(job.command.slot)
    job.resolve(row)
  }

  async function dispatch(index: number, entries: Pending[]) {
    let owner: Lane
    try {
      owner = lane(index)
    } catch {
      for (const job of entries) finish(job, failed(job.command.slot, 'simulation.worker'))
      return
    }
    const sent = performance.now()
    const jobs: Work[] = entries.map(({ command, enqueued }) => {
      queueMs += sent - enqueued
      const state = states[command.slot]
      const recover =
        state.epoch === owner.epoch || command.kind === 'release' ? undefined : state.journal
      return { command, world: state.world, generation: state.generation, recover, checkpointEvery }
    })
    const result = await owner.send({ request: ++request, jobs })
    messages++
    if (result) {
      computeMs += result.computeMs
      threads.set(index, result.thread)
    }
    for (const [i, job] of entries.entries()) {
      finish(job, accept(job.command, owner, result?.rows[i]))
    }
  }
  // Simulations own their mutable state. A declared host write or external
  // effect is a barrier across workers and even across concurrent callers.
  function barrier(command: Command) {
    return 'access' in command && !!(command.access?.writes?.length || command.access?.effects?.length)
  }
  async function drain() {
    while (queue.length) {
      const groups = new Map<number, Pending[]>()
      while (queue.length && borrowed < maxPending) {
        const job = queue[0],
          { command } = job,
          { slot } = command,
          state = states[slot]
        const fence = barrier(command)
        if (fence && borrowed) break
        queue.shift()
        if (job.signal?.aborted) {
          cancelled++
          finish(job, failed(slot, 'simulation.cancelled'))
          continue
        }
        if (command.kind === 'release' && !state.journal) {
          clear(state)
          finish(job, { ok: true, slot, value: undefined })
          continue
        }
        if (
          state.isolated &&
          command.kind !== 'release' &&
          (command.kind !== 'reset' ||
            (command.config.seed === state.isolated.seed &&
              (command.config.episode === undefined ||
                command.config.episode === state.isolated.episode)))
        ) {
          finish(job, failed(slot, 'simulation.isolated'))
          continue
        }
        if (!state.journal && command.kind !== 'reset') {
          finish(job, failed(slot, 'simulation.inactive'))
          continue
        }
        const index = slot % (workers || 1)
        const group = groups.get(index) ?? []
        group.push(job)
        groups.set(index, group)
        borrowed++
        if (fence) {
          barriers++
          break
        }
      }
      peak = Math.max(peak, borrowed)
      await Promise.all([...groups].map(([i, group]) => dispatch(i, group)))
      borrowed = 0
    }
    draining = undefined
  }

  async function submit(commands: readonly Command[], signal?: AbortSignal) {
    if (closing) throw new Error('simulation.closed')
    if (commands.length > capacity) throw new RangeError('simulation.capacity')
    walkData(commands, { nodes: capacity * 4096, depth: 32, numbers: 'schema' })
    const slots = new Set<number>()
    for (const command of commands) {
      const { slot } = command
      if (command.kind === 'reset' && !command.config) throw new TypeError('simulation.config')
      count(slot, 0, capacity - 1)
      if (slots.has(slot)) throw new Error('simulation.duplicate')
      slots.add(slot)
    }
    // One queue position per slot, and at most maxPending detached rows
    // on loan to workers. Copy before yielding so the caller cannot mutate it.
    const started = performance.now()
    const detached = structuredClone(commands)
    const enqueued = performance.now()
    copyMs += enqueued - started
    const rows = detached.map(
      (command) =>
        new Promise<ResultRow>((resolve) => {
          if (busy.has(command.slot)) return resolve(failed(command.slot, 'simulation.busy'))
          busy.add(command.slot)
          queue.push({ enqueued, command, signal, resolve })
        }),
    )
    draining ??= Promise.resolve().then(drain)
    return Promise.all(rows)
  }
  /** Submit independent commands and receive one row per slot in request order. Cancellation only removes work not sent yet. */
  async function batch(commands: readonly PoolCommand[], signal?: AbortSignal): Promise<PoolRow[]> {
    if (!commands.every((c) => ['reset', 'step', 'observe'].includes(c.kind)))
      throw new TypeError('simulation.command')
    return (await submit(commands, signal)) as PoolRow[]
  }
  async function one(command: PoolCommand): Promise<Frame> {
    const [row] = await batch([command])
    if (!row.ok) throw new Error(row.error)
    return row.value
  }
  return {
    /** Submit independent commands and receive one result per slot in request order. */
    batch,
    /** Open or explicitly replace a slot. An uncertain episode requires a fresh key. */
    reset(slot: number, config: Config) {
      return one({ kind: 'reset', slot, config })
    },
    /** Submit both seats atomically against the last published token. */
    step(slot: number, token: Token, actions: Joint) {
      return one({ kind: 'step', slot, token, actions })
    },
    /** Read the current boundary and its new generation after verified worker recovery. */
    observe(slot: number) {
      return one({ kind: 'observe', slot })
    },
    /** Infer compatible seats together and advance each ready match at most once. */
    rollout(
      slots: readonly number[],
      policies: Record<Seat, PoolPolicy>,
      batchSize = capacity * 2,
      signal?: AbortSignal,
    ) {
      return rolloutPolicies(batch, slots, policies, count(batchSize, 1, 8192), signal)
    },
    /** Dispose the resident world and its recovery log while retaining the generation fence. */
    async release(slot: number) {
      const [row] = await submit([{ kind: 'release', slot }])
      if (!row.ok) throw new Error(row.error)
    },
    /** Fence and stop one worker. Idle worlds recover lazily on their next request. */
    async terminate(worker: number) {
      await lanes.get(count(worker, 0, workers - 1))?.close()
    },
    /** Read ownership, bounded queue and recovery counters without advancing any world. */
    inspect() {
      return {
        worlds: states.filter((state) => state.journal).length,
        workers: workers ? lanes.size : 0,
        threads: [...threads.values()],
        subscriptions: [...lanes.values()].reduce((total, owner) => total + owner.listeners(), 0),
        queued: queue.length,
        borrowed,
        peak,
        reused,
        recovered,
        discarded,
        cancelled,
        computeMs,
        copyMs,
        queueMs,
        messages,
        barriers,
      }
    },
    /** Drain admitted rows and join all workers. No new writes are accepted. */
    close() {
      return (closing ??= (async () => {
        await draining
        await Promise.all(Array.from(lanes.values(), (owner) => owner.close()))
        await Promise.all(retired)
        lanes.clear()
        for (const state of states) clear(state)
      })())
    },
  }
}
export type SimulationPool = ReturnType<typeof simulationPool>
