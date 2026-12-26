import { freeze, sameData } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { reserveRoom } from './reservation.js'
import {
  count,
  deny,
  guard,
  only,
  original,
  take,
  track,
  validate,
  type Factory,
  type Inspection,
  type Owner,
  type Instant,
  type Plan,
  type Program,
  type Request,
  type Room,
} from './execution-port.js'

export { openExecutionGroup, type ExecutionGroup } from './execution-group.js'

type Progress = Readonly<{ id: number; tick: number; at: number }>
export type Reply = Progress &
  (
    | { status: 'pending' }
    | {
        status: 'completed' | 'stopped' | 'failed' | 'unknown'
        commits: readonly Instant[]
        failedAt?: number
      }
  )
export type Entry = {
  request: ReturnType<typeof original>
  seq: number
  commits: Instant[]
  reply: Reply
}
export interface ExecutionHost {
  /** Submit a controller request once. Repeating it retrieves the retained result without spending budget. */
  submit(request: Request, maxTurns?: number): Result<Reply>
  /** Spend more budget on the current request with its original input and cuts. */
  resume(id: number, maxTurns?: number): Result<Reply>
  /** Inspect an exact controller request without advancing any clock. */
  lookup(request: Request): Result<Reply>
  /** Read the trusted host's last committed state and first failure. */
  inspect(): Result<Inspection>
  /** Suspend or release the owner's clock between host calls. */
  setPaused(paused: boolean): Result<void>
  /** Release this controller, its retained responses and the room reservation. */
  close(): Result<void>
}

/** Open one private Execution owner for a trusted controller and retain a bounded number of completed responses.
 * Only the runtime factory may create the owner. The returned capability is scoped to one room term. */
export function openExecutionHost<P extends Plan, U extends Program>(
  runtime: Factory<NoInfer<P>, NoInfer<U>>,
  room: Room<P, U> & { history: number },
): Result<ExecutionHost> {
  return attempt(() => {
    if (arguments.length !== 2) deny('unsupported')
    only(room, ['plan', 'program', 'clock', 'history'])
    validate(room)
    const { plan, program, clock, history } = room
    if (!count.positive().safeParse(history).success) deny('capacity')
    const lease = reserveRoom(program.scope.id)
    try {
      const owner = take(runtime.openExecutionWorld(plan, program))
      return bindController(owner, clock, history, lease).controller
    } catch (error) {
      lease.release()
      throw error
    }
  })
}

/** Bind the common bounded reply ledger to a new or privately restored manual owner. */
export function bindController(
  owner: Owner,
  clock: string,
  history: number,
  lease: ReturnType<typeof reserveRoom>,
  saved: Entry[] = [],
) {
  const ledger = track(owner, lease.ownerTerm),
    lock = guard()
  const results = new Map(saved.map((e) => [e.request.id, e] as const))
  const previous = saved.at(-1)
  let last = previous?.request.id ?? 0,
    seq = previous?.seq ?? 0,
    paused = false
  function find(q: ReturnType<typeof original>) {
    const entry = results.get(q.id)
    if (!entry && q.id <= last) deny('expired')
    if (entry && !sameData(q, entry.request)) deny('conflict')
    return entry
  }
  function progress(entry: Entry, maxTurns: number | undefined, first: boolean): Reply {
    if (paused) deny('paused')
    if (maxTurns !== undefined) count.parse(maxTurns)
    const {
      request: { id, ...payload },
      commits,
    } = entry
    const q = { ...payload, clock, seq: entry.seq }
    const before = owner.read()
    // A zero budget admits (or rejects) the entire original before there
    // can be effects. A goal with no work already completes here.
    const report = first ? take(owner.advance({ ...q, maxTurns: 0 })) : undefined
    if (report?.waiting[0]?.reason === 'paused') deny('paused')
    if (first) {
      results.set(id, entry)
      last = id
      seq = entry.seq
    }
    let status: Reply['status'] = 'completed'
    const next =
      report && (report.waiting[0]?.reason !== 'budget' || maxTurns === 0)
        ? { ok: true as const, value: report }
        : attempt(() => take(owner.advance({ ...q, ...(maxTurns !== undefined && { maxTurns }) })))
    if (!next.ok) {
      ledger.fail(before.at, [], next.error.code)
      status = 'unknown'
    } else {
      let tick = before.tick
      for (const n of next.value.notices) {
        const instant = ledger.record(n, ++tick)
        if (instant) commits.push(instant)
      }
      const { pending, waiting, stopped } = next.value
      if (ledger.failure) status = 'failed'
      else if (stopped) status = 'stopped'
      else if (pending.length || waiting[0]?.reason === 'input') {
        const head = pending[0] ?? waiting[0]
        ledger.fail(
          head.at,
          head.path,
          pending.length ? 'execution.pending' : 'execution.input',
          pending[0],
        )
        status = 'unknown'
      } else if (waiting.length) status = 'pending'
    }
    const { tick, at } = owner.read()
    const point = { id, tick, at }
    if (status === 'pending') return (entry.reply = freeze({ ...point, status }))
    if (results.size > history) results.delete(id - history)
    return (entry.reply = freeze({
      ...point,
      status,
      commits,
      ...(status === 'failed' && { failedAt: ledger.failure!.at }),
    }))
  }
  const controller: ExecutionHost = {
    submit(input, maxTurns) {
      return attempt(() =>
        lock.run(() => {
          const request = original(input)
          const prior = find(request)
          if (prior) return prior.reply
          if (ledger.failure || owner.read().stopped) deny('halted')
          if (request.id !== last + 1) deny('order')
          if (results.get(last)?.reply.status === 'pending') deny('pending')
          const { tick, at } = owner.read()
          return progress(
            {
              request,
              seq: seq + 1,
              commits: [],
              reply: { id: request.id, tick, at, status: 'pending' },
            },
            maxTurns,
            true,
          )
        }),
      )
    },
    resume(id, maxTurns) {
      return attempt(() =>
        lock.run(() => {
          const entry = results.get(count.positive().parse(id))
          if (!entry) deny(id <= last ? 'expired' : 'order')
          if (entry.reply.status !== 'pending') return entry.reply
          return progress(entry, maxTurns, false)
        }),
      )
    },
    lookup(input) {
      return attempt(() => lock.run(() => find(original(input))?.reply ?? deny('order')))
    },
    inspect: () => attempt(() => lock.run(ledger.inspect)),
    setPaused(value) {
      return attempt(() =>
        lock.run(() => {
          if (typeof value !== 'boolean') deny('invalid')
          if (ledger.failure || owner.read().stopped) deny('halted')
          take(owner.setPaused(value))
          paused = value
        }),
      )
    },
    close: () =>
      attempt(() =>
        lock.close(() => {
          results.clear()
          try {
            owner.dispose()
          } finally {
            lease.release()
          }
        }),
      ),
  }

  return { controller: Object.freeze(controller), entries: () => structuredClone([...results.values()]) }
}
