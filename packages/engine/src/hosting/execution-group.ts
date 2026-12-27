import { z } from 'zod'
import { freeze, sameData, checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { attempt, type EngineIssue, type Result } from '../result.js'
import { reserveRoom } from './reservation.js'
import { fundingSeconds } from './time.js'
import {
  count,
  deny,
  guard,
  only,
  take,
  time,
  track,
  validate,
  type Factory,
  type Inspection,
  type Instant,
  type Notice,
  type Owner,
  type Plan,
  type Program,
  type Room,
  type Stamp,
} from './execution-port.js'

type Source = 'virtual' | 'realtime'
type Frame = Readonly<{
  seq: number
  through: number
  pause?: readonly string[]
  resume?: readonly string[]
}>
type Batch = readonly Readonly<{
  id: string
  tick: number
  at: number
  elapsed: number
  commits: readonly Instant[]
  failedAt?: number
}>[]
type AutoRoom<P extends Plan, U extends Program> = Room<P, U> & { inputs?: readonly Stamp[] }
type Scheduler = {
  advance(
    seconds: number,
    source: Source,
    budget: { maxSteps?: number },
  ): Result<{ failures: readonly EngineIssue[]; notices: readonly Notice[] }>
  inspect(id: string): Result<{ elapsed: number }>
}
type Automatic<P extends Plan, U extends Program, W extends Owner> = Factory<P, U, W> & {
  createExecutionScheduler(
    entries: readonly {
      world: NoInfer<W>
      clock: string
      time: { source: Source }
      inputs?: readonly Stamp[]
    }[],
  ): Result<Scheduler>
}
const frame = z.strictObject({
  seq: count.positive(),
  through: time,
  pause: z.array(id).default([]),
  resume: z.array(id).default([]),
})
export interface ExecutionGroup {
  /** Fund this source once to an absolute microsecond boundary and then apply pause changes. */
  sample(frame: Frame, maxSteps?: number): Result<Batch>
  /** Spend the shared budget on outstanding turns without adding elapsed time. */
  drain(maxSteps?: number): Result<Batch>
  /** Read one owner's last committed state and first failure on the trusted host. */
  inspect(roomId: string): Result<Inspection>
  /** Release all owned worlds and their room reservations. */
  close(): Result<void>
}

/** Schedule only fresh, private Execution owners from plans with a fixed same-clock input tape.
 * Each owner is advanced exclusively by the supplied runtime scheduler. */
export function openExecutionGroup<P extends Plan, U extends Program, W extends Owner>(
  runtime: Automatic<NoInfer<P>, NoInfer<U>, W>,
  options: { source: Source; rooms: readonly AutoRoom<P, U>[] },
): Result<ExecutionGroup> {
  return attempt(() => {
    if (arguments.length !== 2) deny('unsupported')
    only(options, ['source', 'rooms'])
    const { source, rooms } = options
    if ((source !== 'virtual' && source !== 'realtime') || !Array.isArray(rooms) || !rooms.length)
      deny('unsupported')
    const lock = guard()
    const leases: ReturnType<typeof reserveRoom>[] = []
    const worlds = new Map<string, { owner: W; ledger: ReturnType<typeof track> }>()
    const release = () => {
      try {
        for (const { owner } of worlds.values()) owner.dispose()
      } finally {
        worlds.clear()
        for (const lease of leases) lease.release()
      }
    }
    try {
      const specs = rooms.map((room) => {
        only(room, ['plan', 'program', 'clock', 'inputs'])
        if (room.inputs !== undefined && !Array.isArray(room.inputs)) deny('unsupported')
        const inputs = validate(room, room.inputs ?? [])
        const lease = reserveRoom(room.program.scope.id)
        leases.push(lease)
        return { plan: room.plan, program: room.program, clock: room.clock, inputs, lease }
      })
      const entries = specs.map(({ plan, program, clock, inputs, lease }) => {
        const owner = take(runtime.openExecutionWorld(plan, program))
        worlds.set(program.scope.id, { owner, ledger: track(owner, lease.ownerTerm) })
        return { world: owner, clock, inputs, time: { source } }
      })
      const scheduler = take(runtime.createExecutionScheduler(entries))
      const get = (name: string) => worlds.get(name) ?? deny('invalid')
      let last: { sample: z.output<typeof frame>; reply: Batch } | undefined
      let halted = false
      function advance(elapsed: number, maxSteps?: number) {
        if (halted) deny('halted')
        if (maxSteps !== undefined) count.parse(maxSteps)
        const seconds = fundingSeconds(elapsed)
        const rows = new Map(
          [...worlds].map(([id, { owner }]) => [
            id,
            { id, tick: owner.read().tick, commits: [] as Instant[] },
          ]),
        )
        // If an unexpected error prevents attributing a result to an owner,
        // never reissue this elapsed interval to the entire group.
        halted = true
        const batch = take(
          scheduler.advance(seconds, source, maxSteps === undefined ? {} : { maxSteps }),
        )
        const attributed = new Set<EngineIssue>()
        for (const n of batch.notices) {
          const id = n.turn[0].ticket.scope.id
          const row = rows.get(id)!
          const instant = get(id).ledger.record(n, row.tick + 1)
          if (instant) {
            row.tick++
            row.commits.push(instant)
          }
          if (n.receipt.status === 'failed') attributed.add(n.receipt.error)
        }
        for (const error of batch.failures) {
          if (attributed.has(error)) continue
          const name = error.context.id
          if (typeof name !== 'string' || !worlds.has(name)) deny('unknown')
          const { owner, ledger } = get(name)
          ledger.fail(owner.read().at, [], error.code)
          take(owner.setPaused(true))
        }
        const result = freeze(
          [...rows.values()].map(({ id, commits }) => {
            const { owner, ledger } = get(id)
            const { tick, at } = owner.read()
            return {
              id,
              tick,
              at,
              commits,
              elapsed: take(scheduler.inspect(id)).elapsed,
              ...(ledger.failure && { failedAt: ledger.failure.at }),
            }
          }),
        )
        halted = false
        return result
      }
      const group: ExecutionGroup = {
        sample(input, maxSteps) {
          return attempt(() =>
            lock.run(() => {
              checkTree(input)
              const sample = frame.parse(input)
              if (last && sample.seq === last.sample.seq) {
                if (!sameData(sample, last.sample)) deny('conflict')
                return last.reply
              }
              const prev = last?.sample.seq ?? 0
              if (sample.seq < prev) deny('expired')
              if (sample.seq !== prev + 1) deny('order')
              const delta = sample.through - (last?.sample.through ?? 0)
              if (delta < 0) deny('time')
              const controls = [...sample.pause, ...sample.resume]
              if (new Set(controls).size !== controls.length) deny('conflict')
              for (const name of controls) get(name)
              const reply = advance(delta, maxSteps)
              halted = true
              for (const name of controls) {
                const { owner, ledger } = get(name)
                if (!ledger.failure && !owner.read().stopped)
                  take(owner.setPaused(sample.pause.includes(name)))
              }
              last = { sample, reply }
              halted = false
              return reply
            }),
          )
        },
        drain: (maxSteps) =>
          attempt(() => lock.run(() => (last ? advance(0, maxSteps) : deny('order')))),
        inspect: (id) => attempt(() => lock.run(() => get(id).ledger.inspect())),
        close: () => attempt(() => lock.close(release)),
      }
      return Object.freeze(group)
    } catch (error) {
      release()
      throw error
    }
  })
}
