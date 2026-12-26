import { z } from 'zod'
import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import { interval, millionths, type WorldClock } from './clock.js'
import type { LinkedWorld } from './definition.js'

export const budgetSchema = z.strictObject({
  maxSteps: z.int().nonnegative().optional(),
  budgetMs: z.number().positive().optional(),
})
export type FrameBudget = z.input<typeof budgetSchema>
export type Scheduled = {
  readonly handle: { id: string; generation: number }
  readonly status: string
  readonly def: LinkedWorld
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
) {
  if (source !== 'virtual' && source !== 'realtime') throw new EngineFault(issue('world.source'))
  const delta = interval(seconds)
  const { maxSteps = Number.MAX_SAFE_INTEGER, budgetMs } = budgetSchema.parse(limits)
  // Compare elapsed work in ns. Adding 8.333 ms to 16.666 ms can otherwise
  // leave a positive remainder at exactly 24.999 ms and admit another step.
  const budgetNs = budgetMs === undefined ? undefined : millionths(budgetMs)
  const startNs = budgetNs === undefined ? 0 : millionths(now())
  const failures: EngineIssue[] = []
  const jobs = []
  for (const world of worlds) {
    const { clock, def } = world
    const policy = def.spec.execution
    if (
      world.status !== 'running' ||
      clock.policy.source !== source ||
      (!clock.visible && policy.visibility === 'visible')
    )
      continue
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
    if (!clock.due) continue
    const limit = clock.visible
      ? policy.maxSteps
      : Math.min(policy.maxSteps, policy.backgroundSteps ?? Infinity)
    jobs.push({ world, policy, limit, count: 0, spentNs: 0 })
  }
  jobs.sort(
    (a, b) =>
      b.world.clock.deferred - a.world.clock.deferred ||
      b.policy.priority - a.policy.priority ||
      (a.world.handle.id < b.world.handle.id ? -1 : 1),
  )
  let remaining = maxSteps
  let active = true
  rounds: while (active && remaining > 0) {
    active = false
    for (const job of jobs) {
      const { world, policy, limit } = job
      if (
        !world.clock.due ||
        job.count >= limit ||
        world.status !== 'running' ||
        (policy.budgetMs !== undefined && job.spentNs >= millionths(policy.budgetMs))
      )
        continue
      if (!remaining || (budgetNs !== undefined && millionths(now()) - startNs >= budgetNs)) break rounds
      const start = policy.budgetMs === undefined ? 0 : millionths(now())
      remaining--
      job.count++
      try {
        world.tick(false)
      } catch (error) {
        failures.push(asIssue(error))
      }
      if (policy.budgetMs !== undefined) job.spentNs += millionths(now()) - start
      active ||= world.clock.due && job.count < limit
    }
  }
  for (const { world, policy, count, limit } of jobs) {
    // A caller can drop missed time without forfeiting the next opportunity
    // to run. Only jobs eligible for this round earn scheduling priority.
    world.clock.deferred =
      limit > 0 && !count ? Math.min(Number.MAX_SAFE_INTEGER, world.clock.deferred + 1) : 0
    if (policy.catchUp === 'discard' && world.status === 'running') world.clock.discard()
  }
  return failures
}
