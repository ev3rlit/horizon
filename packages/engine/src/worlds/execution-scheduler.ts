import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { attempt, type Result, type EngineIssue } from '../result.js'
import type { Notice, Scope, Stamp } from '../execution/types.js'
import { reject } from '../execution/schema.js'
import { interval } from './clock.js'
import { executionSchema, type WorldDefinition } from './definition.js'
import type { ExecutionWorld } from './execution.js'
import { fail, scopeKey, take, TurnClock, type SavedTurnClock } from './execution-turn.js'
import { schedule, type Scheduled, type FrameBudget, type Rotation } from './scheduler.js'

type Owner = Pick<ExecutionWorld<unknown>, 'read' | 'advance' | 'nextDue'>
type Source = 'virtual' | 'realtime'
export type ScheduledExecution = Readonly<{
  world: Owner
  clock: string
  time?: { source?: Source; scale?: number }
  execution?: WorldDefinition['execution']
  inputs?: readonly Stamp[]
  /** Apply the optional two-second and 256-command high water marks. */
  bounded?: boolean
}>
export type SavedExecutionScheduler = Readonly<{
  version: 1
  entries: readonly SavedTurnClock[]
  cursors: Readonly<Record<Source, readonly (readonly [number, string])[]>>
  calls: number
  attempts: number
}>
export type ExecutionFunding = Readonly<{
  scope: Scope
  from: number
  elapsed: number
  seconds: number
  status: 'accepted' | 'refused' | 'excluded' | 'skipped'
  reason: string
}>
export type ExecutionScheduleOptions = Readonly<{
  /** Fund only these owners. Already funded deadlines remain eligible. */
  fund?: readonly string[]
  /** Replay a prior frame's integer cutoffs without consulting a wall clock. */
  replay?: readonly string[]
}>
export type ExecutionScheduler = Readonly<{
  /** Fund the matching clocks and give each eligible world one complete logical turn per round. */
  advance(
    seconds: number,
    source?: Source,
    limits?: FrameBudget,
    options?: ExecutionScheduleOptions,
  ): Result<{
    failures: readonly EngineIssue[]
    notices: readonly Notice[]
    source: Source
    eligible: readonly string[]
    attempts: readonly string[]
    funding: readonly ExecutionFunding[]
  }>
  /** Admit the entire batch before closing any interval. Return receipts in submission order. */
  enqueue(scope: Scope, batch: readonly Stamp[]): Result<readonly ('accepted' | 'duplicate')[]>
  /** Convert an offset from the last funded instant to logical microseconds without advancing. */
  project(id: string, seconds: number): Result<number>
  /** Save registered native worlds and the scheduler between public calls. */
  snapshot(): Result<SavedExecutionScheduler>
  /** Set visibility without changing the world's own pause state. */
  setVisible(id: string, visible: boolean): Result<void>
  /** Inspect funded and committed microseconds, independently of wall time. */
  inspect(
    id: string,
  ): Result<
    Readonly<{ elapsed: number; position: number; steps: number; deferred: number; visible: boolean }>
  >
  /** Report pending deadlines, input consumption, pressure and the last scheduling stop. */
  diagnostics(id: string): Result<Readonly<ReturnType<TurnClock['diagnostics']>>>
}>

const sources = ['virtual', 'realtime'] as const
const cursors = z.array(z.tuple([z.int(), z.string()]))
const envelope = z.strictObject({
  version: z.literal(1),
  entries: z.array(z.unknown()),
  cursors: z.strictObject({ virtual: cursors, realtime: cursors }),
  calls: z.int().nonnegative(),
  attempts: z.int().nonnegative(),
})
type Job = Scheduled & { clock: TurnClock }

function open(
  entries: readonly ScheduledExecution[],
  now: () => number,
  checkpoint?: { saved: SavedExecutionScheduler; expected: SavedExecutionScheduler },
): Result<ExecutionScheduler> {
  return attempt(
    () => {
      const jobs = new Map<string, Job>()
      const cursor = { virtual: new Map<number, string>(), realtime: new Map<number, string>() }
      const saved = checkpoint?.saved
      if (checkpoint) {
        checkTree(saved)
        checkTree(checkpoint.expected)
        if (
          !saved ||
          !envelope.safeParse(saved).success ||
          entries.length !== saved.entries.length ||
          !sameData(saved, checkpoint.expected)
        )
          fail('snapshot')
      }
      let calls = saved?.calls ?? 0
      let attempts = saved?.attempts ?? 0
      let notices: Notice[] = []
      let busy = false
      const generations = new Map<string, Scope>()
      for (const [i, entry] of entries.entries()) {
        const { world } = entry
        const { scope: handle, tick, stopped } = world.read()
        if (jobs.has(handle.id) || (!saved && (tick || stopped)) || (saved && entry.inputs))
          fail('owner')
        const execution = executionSchema.parse(entry.execution ?? {})
        if (execution.catchUp === 'discard') fail('unsupported')
        take(world.nextDue(entry.clock))
        const clock = new TurnClock(entry)
        if (clock.control?.claimed || clock.control?.started || (!saved && clock.control?.saved))
          fail('owner')
        if (saved) generations.set(scopeKey(saved.entries[i].world.execution.scope), handle)
        jobs.set(handle.id, {
          handle,
          def: { source: ['worlds', i], spec: { execution } },
          clock,
          get status() {
            return clock.state
          },
          tick: () => clock.run(notices),
        })
      }
      if (saved)
        for (const [i, job] of [...jobs.values()].entries()) {
          job.clock.restore(saved.entries[i], job.def.spec.execution, generations)
        }
      if (saved)
        for (const source of sources) {
          for (const [priority, id] of saved.cursors[source]) {
            const job = jobs.get(id)
            if (
              !job ||
              job.clock.policy.source !== source ||
              job.def.spec.execution.priority !== priority ||
              cursor[source].has(priority)
            )
              fail('snapshot')
            cursor[source].set(priority, id)
          }
        }
      // Claim only after the entire candidate has been checked, never a prefix.
      const controls = [...jobs.values()].flatMap((j) => (j.clock.control ? [j.clock.control] : []))
      for (const control of controls) {
        control.claimed = true
        control.saved = undefined
      }
      function guarded<T>(fn: () => T) {
        return attempt(() => {
          if (busy) fail('busy')
          busy = true
          for (const control of controls) control.busy = true
          try {
            return fn()
          } finally {
            for (const control of controls) control.busy = false
            busy = false
          }
        })
      }
      const byId = (id: string) => jobs.get(id)?.clock ?? fail('missing')
      const scheduler: ExecutionScheduler = {
        advance(seconds, source = 'virtual', limits = {}, options = {}) {
          return guarded(() => {
            const { fund, replay } = options
            const requested = fund && new Set(fund)
            if (requested && requested.size !== fund!.length) fail('source')
            for (const id of requested ?? []) if (byId(id).policy.source !== source) fail('source')
            const cutoffs = replay ? new Map([...jobs.keys()].map((id) => [id, 0])) : undefined
            if (cutoffs)
              for (const id of replay!) {
                if (byId(id).policy.source !== source) fail('source')
                cutoffs.set(id, cutoffs.get(id)! + 1)
              }
            const rotation: Rotation = {
              eligible: [],
              attempts: [],
              stops: new Map(),
              replay: cutoffs,
            }
            const matching = [...jobs.values()].filter((j) => j.clock.policy.source === source)
            const before = matching.map(({ clock, handle }) => {
              clock.fundEnabled = !requested || requested.has(handle.id)
              clock.status = 'excluded'
              return clock.elapsed
            })
            notices = []
            const failures = schedule(
              jobs.values(),
              seconds,
              source,
              limits,
              now,
              cursor[source],
              rotation,
            )
            calls++
            attempts += rotation.attempts.length
            const funding = matching.map(({ clock, handle }, i) => {
              const { status, elapsed } = clock
              if (status === 'excluded')
                clock.reason =
                  clock.state === 'paused' || (!clock.control && clock.reason === 'paused')
                    ? 'paused'
                    : clock.state === 'stopped'
                      ? 'stopped'
                      : 'hidden'
              clock.reason = rotation.stops.get(handle.id) ?? clock.reason
              return {
                scope: { ...handle },
                from: before[i],
                elapsed,
                seconds,
                status,
                reason: clock.failed ? 'failed' : clock.reason,
              }
            })
            return freeze({
              failures,
              notices,
              source,
              eligible: rotation.eligible,
              attempts: rotation.attempts,
              funding,
            })
          })
        },
        enqueue(scope, batch) {
          return guarded(() => {
            const job = jobs.get(scope.id)
            if (!job || !sameData(scope, job.handle)) reject('generation')
            return job.clock.enqueue(batch)
          })
        },
        project(id, seconds) {
          return guarded(() => {
            const job = jobs.get(id) ?? fail('missing')
            const { clock } = job
            if (
              clock.state === 'paused' ||
              (!clock.visible && job.def.spec.execution.visibility === 'visible')
            )
              fail('paused')
            if (clock.state !== 'running') fail('closed')
            const projected = clock.copy()
            projected.add(interval(seconds))
            return projected.elapsed
          })
        },
        snapshot() {
          return guarded(() => {
            const state: SavedExecutionScheduler = {
              version: 1,
              calls,
              attempts,
              entries: [...jobs.values()].map(({ clock, def }) => clock.checkpoint(def.spec.execution)),
              cursors: { virtual: [...cursor.virtual], realtime: [...cursor.realtime] },
            }
            checkTree(state)
            return freeze(state)
          })
        },
        setVisible(id, visible) {
          return guarded(() => {
            byId(id).visible = z.boolean().parse(visible)
          })
        },
        inspect(id) {
          return attempt(() => {
            const { elapsed, position, steps, deferred, visible } = byId(id)
            return freeze({ elapsed, position, steps, deferred, visible })
          })
        },
        diagnostics(id) {
          return attempt(() => freeze(byId(id).diagnostics()))
        },
      }
      return Object.freeze(scheduler)
    },
    'compile',
    'world.scheduler',
  )
}

/** Share the existing round-robin world budget across fresh execution owners.
 * Each supplied clock is driven exclusively here. Discarding unresolved turns is unsupported. */
export function createExecutionScheduler(
  entries: readonly ScheduledExecution[],
  now: () => number = () => performance.now(),
): Result<ExecutionScheduler> {
  return open(entries, now)
}

/** Restore already reopened owners only after checking the full checkpoint against
 * an independently retained record of the expected prefix, in registration order. */
export function restoreExecutionScheduler(
  entries: readonly ScheduledExecution[],
  saved: SavedExecutionScheduler,
  expected: SavedExecutionScheduler,
  now: () => number = () => performance.now(),
): Result<ExecutionScheduler> {
  return open(entries, now, { saved, expected })
}
