/**
 * Host one live world per room with read-only spectators and optional step-timed commands.
 * @module
 */
import { from } from '../declaration/compiler.js'
import { host } from '../declaration/index.js'
import { seed } from '../declaration/random.js'
import { run, close, type Session } from '../declaration/state.js'
import { instance } from '../declaration/world.js'
import { sameData } from '../declarations.js'
import { reserveRoom, type Reservation } from './reservation.js'
import {
  asIssue,
  attempt,
  EngineFault,
  issue,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { captureWorld, onScopeChange } from '../worlds/capture.js'
import type { WorldHandle, WorldOutput } from '../worlds/instance.js'
import { externalProcessor } from '../worlds/processors.js'
import type { CommandHost } from './commands.js'
import {
  openGroup,
  type GroupEntry,
  type GroupOptions,
  type HostingGroup,
  type GroupBinding,
} from './group.js'
import { openDurable, type DurableOptions, type DurableRoom } from './durable.js'
export type { DurableOptions, DurableRoom, DurableStatus, Delivery } from './durable.js'
import { commandRoom } from './play.js'
import type { RoomFragments } from './definition.js'
import { linkHosting, type HostingReport, type LinkedRoom } from './link.js'
import { audience, type Spectator } from './spectator.js'

export { openDurableExecution, type DurableExecutionHost } from './durable-execution.js'
export * from './training.js'
export { composeRooms, roomFragment, type RoomDeclaration, type RoomFragments } from './definition.js'
export type { GroupEntry, GroupOptions, HostingGroup, TimedRoom, FundingRecord } from './group.js'
export type { TimeSample, TimeReport } from './time.js'
export type { InputRecord, StepRecord, StepControl, JointDecision, DecisionResult } from './manual.js'
export {
  openExecutionHost,
  openExecutionGroup,
  type ExecutionHost,
  type ExecutionGroup,
} from './execution.js'
export type { HostingReport } from './link.js'
export {
  spectatorView,
  type Spectator,
  type SpectatorView,
  type SpectatorFrame,
  type SpectatorCursor,
} from './spectator.js'

export type {
  CommandConnection,
  CommandFinal,
  CommandHost,
  CommandLookup,
  CommandOutcome,
  CommandProgress,
  CommandReply,
  CommandRequest,
  CommandScope,
} from './commands.js'

export interface HostedRoom {
  /** Trusted participant management, only for rooms that declare command version 2. */
  readonly commands?: CommandHost
  /** Authorize a local seat for a peer. Reusing a seat revokes its previous connection first. */
  watch(seat: string, peer: string): Result<Spectator>
  /** Withdraw the seat's commands and local replica between host operations. */
  revoke(seat: string): void
  /** Count live spectator connections without exposing their identities. */
  count(): number
  /** Release the owned world and close its session while still exclusive.
   * After replacement, clock change or adding another world, the host closes the session. */
  close(): Result<void>
}

export type OwnedRoom = Readonly<{ room: HostedRoom; session: Session }>
export type OpenOptions = {
  seed?: number
  /** Receive original game outputs on the trusted host, including time-zero rules. */
  onOutput?: (message: WorldOutput) => void
}

export interface HostingPlan {
  readonly report: readonly HostingReport[]
  /** Claim a persistent slot and publish only saved results. Resume explicitly fences the previous writer. */
  openDurable(type: string, roomId: string, options: DurableOptions): Promise<Result<DurableRoom>>
  /** Reserve and start timed rooms together on a single private scheduler. */
  openGroup(rooms: readonly GroupEntry[], options?: GroupOptions): Result<HostingGroup>
  /** Start a single manual world. Keep this result, including the session, on the trusted host. */
  open(type: string, roomId: string, options?: OpenOptions): Result<OwnedRoom>
  /** Borrow a running or paused world by its actual local handle without acquiring clock or close rights. */
  attach<T>(type: string, roomId: string, session: Session<T>, handle: WorldHandle): Result<HostedRoom>
}

// Different compiled plans share the same in-process room namespace. The
// instance itself enforces exclusion across aliases of the same world.
const owners = new WeakMap<WorldHandle, SourcePath>()
const bindingFailures = new Map([
  ['world.owner', 'owner'],
  ['world.busy', 'busy'],
  ['world.stale', 'stale'],
  ['runtime.closed', 'closed'],
  ['world.closed', 'closed'],
])

function reject(code: string, path: SourcePath, cause?: EngineIssue): never {
  throw new EngineFault(
    issue('hosting.' + code, {
      kind: 'rejection',
      path,
      ...(cause && { cause }),
    }),
  )
}

function reserve<T>(linked: LinkedRoom, roomId: string, start: (lease: Reservation) => T): T {
  const lease = reserveRoom(roomId, linked.paths.owner)
  try {
    return start(lease)
  } catch (error) {
    lease.release()
    const cause = asIssue(error)
    if (cause.code.startsWith('hosting.')) throw error
    reject(bindingFailures.get(cause.code) ?? 'unavailable', linked.paths.owner, cause)
  }
}

function bind<T>(
  linked: LinkedRoom,
  roomId: string,
  lease: Reservation,
  session: Session<T>,
  handle: WorldHandle,
  owned: boolean,
  group?: GroupBinding,
): HostedRoom {
  const columns = [...linked.fields.values()]
  const { spec, paths, definition } = linked
  let closing = false
  const live = host(session)
  const owner = owners.get(handle)
  // A retained room (or just its close function) must not keep a released
  // session, generation or its runtime alive.
  let binding: { session: Session<T>; live: typeof live; handle: WorldHandle } | undefined = {
    session,
    live,
    handle,
  }
  const capture = captureWorld(
    live,
    handle,
    columns.map((c) => c.field.signal),
    (actual, custom) => {
      if (owner) reject('owner', paths.owner, issue('world.owner', { path: owner }))
      if (custom || externalProcessor(actual.spec.game)) reject('unsupported', paths.world)
      if (actual.spec.id !== spec.world || !sameData(actual.spec.game, definition.spec.game))
        reject('game', paths.world, issue('hosting.game', { path: [...actual.source, 'game'] }))
      if (!sameData(actual.spec.clock, definition.spec.clock))
        reject('driver', paths.driver, issue('hosting.driver', { path: [...actual.source, 'clock'] }))
    },
    () => invalidate(closing ? 'closed' : 'stale'),
  )
  const address = { roomId, ownerTerm: lease.ownerTerm, generation: handle.generation }
  const seats = audience(address, columns, capture.read)
  const play = spec.commands
    ? commandRoom(
        live,
        handle,
        address,
        linked.actions,
        spec.commands.history,
        seats.revoke,
        group && linked.timing
          ? {
              type: spec.id,
              seed: group.seed,
              hz: definition.spec.clock.hz,
              source: definition.spec.clock.source,
              timing: linked.timing,
              time: group.time,
              step: () => binding!.live.step(binding!.handle),
              values: () =>
                columns.map((column) => binding!.live.read(binding!.handle, column.field.signal)),
            }
          : undefined,
      )
    : undefined
  owners.set(handle, paths.owner)
  let current = true
  let ownsSession = owned && !group
  if (ownsSession) {
    onScopeChange(live, () => {
      ownsSession = false
      if (!current) binding = undefined
    })
  }

  function invalidate(reason: 'closed' | 'stale') {
    if (!current || !binding) return
    current = false
    owners.delete(binding.handle)
    if (!ownsSession) binding = undefined
    play?.end()
    seats.end(reason)
    group?.release()
    group = undefined
    lease.release()
  }
  return Object.freeze({
    ...(play && { commands: play.commands }),
    ...(play?.control && { control: play.control }),
    watch(seat: string, peer: string) {
      if (current && play) {
        const allowed = play.authorizeView(seat, peer)
        if (!allowed.ok) return allowed
      }
      return seats.watch(seat, peer)
    },
    revoke(seat: string) {
      if (current && play) play.revoke(seat)
      else seats.revoke(seat)
    },
    count: seats.count,
    close: () =>
      attempt(() => {
        if (!binding) return
        const { live, handle, session } = binding
        group?.time?.assertIdle()
        closing = true
        try {
          // A new sibling shares the session, but the original room still
          // owns its bound world. Never infer ownership from an empty list.
          if (ownsSession) close(session)
          else if (owned && current) live.dispose(handle)
          capture.close()
          invalidate('closed')
          binding = undefined
        } catch (error) {
          const cause = asIssue(error)
          reject(cause.code === 'world.busy' ? 'busy' : 'unavailable', paths.owner, cause)
        } finally {
          closing = false
        }
      }),
  })
}

/** Link room types, world definitions and named Network policies without creating a game. */
export function compileHosting(
  rooms: RoomFragments,
  project: unknown,
  replications: Readonly<Record<string, unknown>>,
): Result<HostingPlan> {
  return attempt(
    () => {
      const linked = linkHosting(rooms, project, replications)
      const plan: HostingPlan = {
        report: linked.report,
        openDurable: (type, roomId, options) => openDurable(linked, type, roomId, options),
        openGroup: (rooms, options = {}) => openGroup(linked, bind, rooms, options),
        open(type, roomId, options = {}) {
          return attempt(() => {
            const selected = linked.room(type)
            if (!selected.report.open)
              reject(
                'unsupported',
                linked.project.ir.routes.length ? ['project', 'routes'] : selected.paths.driver,
              )
            return reserve(selected, roomId, (lease) => {
              const world = instance(roomId, selected.spec.world, seed(options.seed ?? 0))
              const session = run(from(linked.project.ir, world), { onOutput: options.onOutput })
              try {
                const room = bind(selected, roomId, lease, session, host(session).list()[0], true)
                return Object.freeze({ room, session })
              } catch (error) {
                close(session)
                throw error
              }
            })
          })
        },
        attach(type, roomId, session, handle) {
          return attempt(() => {
            const selected = linked.room(type)
            if (!selected.report.attach)
              reject('unsupported', selected.paths.commands ?? selected.paths.driver)
            return reserve(selected, roomId, (lease) =>
              bind(selected, roomId, lease, session, handle, false),
            )
          })
        },
      }
      return Object.freeze(plan)
    },
    'compile',
    'hosting.invalid',
  )
}
