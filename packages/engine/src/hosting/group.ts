import { z } from 'zod'
import { from } from '../declaration/compiler.js'
import { host } from '../declaration/index.js'
import { seed } from '../declaration/random.js'
import { run, close, type Session } from '../declaration/state.js'
import { instance } from '../declaration/world.js'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { deny } from '../network/actions.js'
import { attempt, EngineFault, type Result } from '../result.js'
import type { WorldHandle, WorldOutput } from '../worlds/instance.js'
import type { FrameBudget } from '../worlds/scheduler.js'
import type { HostedRoom, OpenOptions } from './index.js'
import type { linkHosting, LinkedRoom } from './link.js'
import type { CommandHost } from './commands.js'
import type { StepControl } from './manual.js'
import { reserveRoom, type Reservation } from './reservation.js'
import { createTime, type TimeReport, type TimeSample } from './time.js'

const entries = z.array(z.strictObject({ type: id, roomId: id, seed: z.uint32().default(0) })).min(1)
export type GroupEntry = Readonly<z.input<typeof entries>[number]>
export type GroupOptions = Pick<OpenOptions, 'onOutput'> & {
  /** Supply monotonic integer microseconds in the same coordinate system as the sample timestamps. */
  nowUs?: () => number
}
export type TimedRoom = HostedRoom & { readonly commands: CommandHost; readonly control: StepControl }
export type FundingRecord = Readonly<{ sample?: TimeSample; limits: FrameBudget; result: TimeReport }>
export interface HostingGroup {
  /** Get the trusted controller for one member of this group, without exposing the runtime. */
  room(roomId: string): Result<TimedRoom>
  /** Fund the entire scheduler once, applying requested pause changes at the end. */
  sample(sample: TimeSample, limits?: FrameBudget): Result<TimeReport>
  /** Use additional work budget without adding elapsed time. */
  drain(limits?: FrameBudget): Result<TimeReport>
  /** Read current per-room funding and commitment separately. */
  inspect(): Result<TimeReport>
  /** Read accepted funding calls, excluding duplicate samples. */
  history(): readonly FundingRecord[]
  /** Dispose the private session and release every remaining reservation. */
  close(): Result<void>
}
export type GroupBinding = { time?: ReturnType<typeof createTime>; seed: number; release(): void }
type Bind = (
  spec: LinkedRoom,
  roomId: string,
  lease: Reservation,
  session: Session,
  handle: WorldHandle,
  owned: boolean,
  group: GroupBinding,
) => HostedRoom

export function openGroup(
  linked: ReturnType<typeof linkHosting>,
  bind: Bind,
  input: readonly GroupEntry[],
  options: GroupOptions,
): Result<HostingGroup> {
  return attempt(() => {
    checkTree(input)
    const parsed = entries.safeParse(input)
    if (!parsed.success) deny('hosting.invalid')
    const rows = parsed.data.map((row) => ({ ...row, link: linked.room(row.type) }))
    const source = rows[0].link.definition.spec.clock.source
    for (const { link } of rows) {
      if (!link.timing) deny('hosting.unsupported')
      if (link.definition.spec.clock.source !== source) deny('hosting.driver')
    }
    const leases: Reservation[] = []
    const rooms = new Map<string, TimedRoom>()
    const history: FundingRecord[] = []
    let session: Session | undefined
    const initial: WorldOutput[] = []
    let starting = true
    const emit = options.onOutput
    try {
      for (const { link, roomId } of rows) leases.push(reserveRoom(roomId, link.paths.owner))
      const definitions = rows.map((row) => instance(row.roomId, row.link.spec.world, seed(row.seed)))
      session = run(from(linked.project.ir, definitions), {
        onOutput: (message) => {
          if (starting) initial.push(message)
          else emit?.(message)
        },
      })
      const live = host(session)
      const handles = live.list()
      const time =
        source === 'manual'
          ? undefined
          : createTime(
              live,
              handles,
              source,
              options.nowUs ??
                (source === 'virtual' ? () => 0 : () => Math.floor(performance.now() * 1000)),
            )
      const members = new Map(handles.map((h) => [h.id, h]))
      for (const [i, row] of rows.entries()) {
        const { roomId, link } = row
        const room = bind(link, roomId, leases[i], session, members.get(roomId)!, true, {
          time,
          seed: row.seed,
          release() {
            rooms.delete(roomId)
            time?.release(roomId)
          },
        })
        rooms.set(roomId, room as TimedRoom)
      }
      starting = false
      for (const message of initial) {
        try {
          emit?.(message)
        } catch {
          /* Start is committed. A failed observer must not restart the group. */
        }
      }
      initial.length = 0
      function driver() {
        if (!session) deny('hosting.closed')
        return time ?? deny('hosting.driver')
      }
      function fund(
        sample: TimeSample | undefined,
        limits: FrameBudget,
        drain: boolean,
      ): Result<TimeReport> {
        return attempt(() => {
          const clock = driver()
          if (sample !== undefined) {
            checkTree(sample)
            sample = structuredClone(sample)
          }
          checkTree(limits)
          limits = structuredClone(limits)
          const result = drain ? clock.drain(limits) : clock.sample(sample!, limits)
          if (!result.ok) throw new EngineFault(result.error)
          if (drain || history.at(-1)?.result.seq !== result.value.seq)
            history.push(
              freeze({
                ...(sample && { sample }),
                limits,
                result: result.value,
              }),
            )
          return result.value
        })
      }
      const group: HostingGroup = {
        room: (id) => attempt(() => rooms.get(id) ?? deny('hosting.closed')),
        sample: (input, limits = {}) => fund(input, limits, false),
        drain: (limits = {}) => fund(undefined, limits, true),
        inspect: () =>
          attempt(() => {
            const result = driver().inspect()
            if (!result.ok) throw new EngineFault(result.error)
            return result.value
          }),
        history: () => Object.freeze(history.slice()),
        close: () =>
          attempt(() => {
            if (!session) return
            time?.assertIdle()
            try {
              close(session)
            } catch (error) {
              if (error instanceof EngineFault && error.data.code === 'world.busy') deny('hosting.busy')
              throw error
            }
            session = undefined
            rooms.clear()
          }),
      }
      return Object.freeze(group)
    } catch (error) {
      if (session) close(session)
      for (const lease of leases) lease.release()
      throw error
    }
  })
}
