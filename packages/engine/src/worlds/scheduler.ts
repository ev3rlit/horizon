import { z } from 'zod'
import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import { interval, millionths, type WorldClock } from './clock.js'
import type { LinkedWorld } from './definition.js'

export const budgetSchema = z.strictObject({
  maxSteps: z.int().nonnegative().optional(),
  budgetMs: z.number().positive().optional(),
})
export type FrameBudget = z.input<typeof budgetSchema>

// A private hosting group has a single time source. Each priority remembers
// the last room served, just like an Execution scheduler for that source.
export const groupCursors = new WeakMap<object, Map<number, string>>()

// A replay substitutes integer cutoffs for wall time, never the observed order.
export type Rotation = {
  eligible: string[]
  attempts: string[]
  replay?: ReadonlyMap<string, number>
  stops: Map<string, 'shared' | 'local' | 'background' | 'time'>
}

function compareIds(a: string, b: string, last?: string) {
  if (last !== undefined && a > last !== b > last) return a > last ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}
export type Scheduled = {
  readonly handle: { id: string; generation: number }
  readonly status: string
  readonly def: Pick<LinkedWorld, 'source'> & { readonly spec: Pick<LinkedWorld['spec'], 'execution'> }
  readonly clock: WorldClock
  tick(manual: boolean): void
}

/** The unit of preemption is a complete simulation step. Run one step per
 * eligible world per round. A world skipped by a shared cap gains precedence
 * over worlds already served, then declared priority and stable ID decide. */
export function schedule(
  worlds: Iterable<Scheduled>,
  seconds: number,
  source: 'virtual' | 'realtime',
  limits: FrameBudget,
  now: () => number,
  cursor?: Map<number, string>,
  rotation?: Rotation,
) {
  const rounds = scheduleRounds(worlds, seconds, source, limits, now, cursor, rotation)
  let result = rounds.next()
  while (!result.done) {
    for (const { world, failed } of result.value) {
      try {
        world.tick(false)
      } catch (error) {
        failed(error)
      }
    }
    result = rounds.next()
  }
  return result.value
}

type Attempt = { world: Scheduled; failed(error: unknown): void }

/** Yield independent attempts at a common barrier. Wall-clock scheduling
 * uses a barrier per attempt so the next cutoff observes actual elapsed time. */
export function* scheduleRounds(
  worlds: Iterable<Scheduled>,
  seconds: number,
  source: 'virtual' | 'realtime',
  limits: FrameBudget,
  now: () => number,
  cursor?: Map<number, string>,
  rotation?: Rotation,
): Generator<Attempt[], EngineIssue[]> {
  if (source !== 'virtual' && source !== 'realtime') throw new EngineFault(issue('world.source'))
  const delta = interval(seconds)
  const { maxSteps = Number.MAX_SAFE_INTEGER, budgetMs } = budgetSchema.parse(limits)
  // Use elapsed nanoseconds so 16.666 ms + 8.333 ms stops exactly at 24.999 ms.
  // A replay follows recorded attempt counts without consulting the wall clock.
  const frameNs = rotation?.replay || budgetMs === undefined ? undefined : millionths(budgetMs)
  const startNs = frameNs === undefined ? 0 : millionths(now())
  const failures: EngineIssue[] = []
  const jobs = []
  for (const world of worlds) {
    const { clock, def } = world
    const policy = def.spec.execution
    if (clock.policy.source !== source) continue
    if (world.status !== 'running' || (!clock.visible && policy.visibility === 'visible')) {
      if (cursor) clock.deferred = 0
      continue
    }
    try {
      clock.add(delta)
    } catch (error) {
      const problem = asIssue(error)
      failures.push(
        issue(problem.code, {
          ...problem,
          path: [...def.source, 'clock', ...problem.path],
          context: {
            ...problem.context,
            ...world.handle,
            operation: 'advance',
            tick: clock.position,
            committed: false,
          },
        }),
      )
      continue
    }
    if (!clock.due) {
      if (cursor) clock.deferred = 0
      continue
    }
    const limit = clock.visible
      ? policy.maxSteps
      : Math.min(policy.maxSteps, policy.backgroundSteps ?? Infinity)
    const localNs =
      rotation?.replay || policy.budgetMs === undefined ? undefined : millionths(policy.budgetMs)
    const attempts = rotation?.replay?.get(world.handle.id) ?? limit
    jobs.push({ world, policy, limit, attempts, localNs, count: 0, spentNs: 0 })
  }
  jobs.sort(
    (a, b) =>
      b.world.clock.deferred - a.world.clock.deferred ||
      b.policy.priority - a.policy.priority ||
      compareIds(a.world.handle.id, b.world.handle.id, cursor?.get(a.policy.priority)),
  )
  if (rotation) for (const job of jobs) if (job.limit) rotation.eligible.push(job.world.handle.id)
  const immediate =
    frameNs !== undefined || cursor || rotation || jobs.some((job) => job.localNs !== undefined)
  let remaining = maxSteps
  let active = true
  rounds: while (active && remaining > 0) {
    active = false
    const round: Attempt[] = []
    for (const job of jobs) {
      const { world, policy, limit, attempts, localNs } = job
      if (
        !world.clock.due ||
        job.count >= limit ||
        world.status !== 'running' ||
        job.count >= attempts ||
        (localNs !== undefined && job.spentNs >= localNs)
      )
        continue
      if (!remaining) break
      if (frameNs !== undefined && millionths(now()) - startNs >= frameNs) break rounds
      const start = localNs === undefined ? 0 : millionths(now())
      remaining--
      job.count++
      cursor?.set(policy.priority, world.handle.id)
      rotation?.attempts.push(world.handle.id)
      const attempt: Attempt = {
        world,
        failed(error) {
          const problem = asIssue(error)
          failures.push(
            rotation
              ? issue(problem.code, {
                  ...problem,
                  path: [...world.def.source, ...problem.path],
                  context: {
                    ...problem.context,
                    ...world.handle,
                    operation: 'advance',
                    tick: world.clock.position,
                    committed: false,
                  },
                })
              : problem,
          )
        },
      }
      if (immediate) {
        yield [attempt]
        if (localNs !== undefined) job.spentNs += millionths(now()) - start
        active ||= world.clock.due && job.count < limit
      } else {
        round.push(attempt)
      }
    }
    if (round.length) {
      yield round
      active = true
    }
  }
  for (const { world, policy, count, limit, spentNs, localNs } of jobs) {
    // A caller can drop missed time without forfeiting the next opportunity
    // to run. Only jobs eligible for this round earn scheduling priority.
    world.clock.deferred =
      limit > 0 && !count ? Math.min(Number.MAX_SAFE_INTEGER, world.clock.deferred + 1) : 0
    if (rotation && world.clock.due)
      rotation.stops.set(
        world.handle.id,
        !limit
          ? 'background'
          : count === limit
            ? 'local'
            : (localNs !== undefined && spentNs >= localNs) ||
                (remaining > 0 &&
                  (budgetMs !== undefined || (rotation.replay && policy.budgetMs !== undefined)))
              ? 'time'
              : 'shared',
      )
    if (policy.catchUp === 'discard' && world.status === 'running') world.clock.discard()
  }
  return failures
}
