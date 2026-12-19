import { z } from 'zod'
import { EngineFault, errorSchema, type EngineIssue, type SourcePath } from '../result.js'
import { freeze } from '../declarations.js'

const report = z.strictObject({
  path: z.array(z.union([z.string(), z.int().nonnegative()])),
  branches: z
    .array(
      z.discriminatedUnion('status', [
        z.strictObject({ status: z.enum(['ready', 'pending', 'completed', 'skipped']) }),
        z.strictObject({ status: z.literal('failed'), error: errorSchema }),
      ]),
    )
    .min(1)
    .max(64),
})
export type ParallelReport = z.infer<typeof report>
export type BranchState = 'ready' | 'pending' | 'completed' | 'skipped' | EngineIssue

// A legal declaration can be nearly 32 groups deep. Storing a full report
// inside each child error would exceed the JSON depth budget for snapshots.
const child = report.extend({ at: z.array(z.int().min(0).max(63)).min(1).max(64) })
const saved = report.extend({ children: z.array(child).optional() })
type Child = z.infer<typeof child>
function read(problem: EngineIssue) {
  if (problem.context.parallel === undefined) return
  const result = saved.safeParse(problem.context.parallel)
  if (result.success) return result.data
}

/** Array positions are declaration indices. Causal chains belong to the
 * individual branches, so two independent failures never cause one another. */
export function parallelReport(problem: EngineIssue): ParallelReport | undefined {
  const data = read(problem)
  if (!data) return
  const { path, branches, children } = data
  if (children)
    for (const [i, branch] of branches.entries()) {
      if (branch.status !== 'failed') continue
      const inner = children.find((c) => c.at.length === 1 && c.at[0] === i)
      if (!inner) continue
      const nested = children
        .filter((c) => c.at[0] === i && c.at.length > 1)
        .map((c) => ({ ...c, at: c.at.slice(1) }))
      const parallel = {
        path: inner.path,
        branches: inner.branches,
        ...(nested.length && { children: nested }),
      }
      branch.error.context.parallel = parallel
    }
  return freeze({ path, branches })
}

export function parallelFailure(path: SourcePath, states: BranchState[]): EngineFault {
  const branches: ParallelReport['branches'] = []
  const children: Child[] = []
  const errors: EngineIssue[] = []
  for (const [index, state] of states.entries()) {
    if (typeof state === 'string') branches.push({ status: state })
    else {
      errors.push(state)
      const inner = read(state)
      if (inner) {
        children.push({ at: [index], path: inner.path, branches: inner.branches })
        for (const node of inner.children ?? []) children.push({ ...node, at: [index, ...node.at] })
        const context = { ...state.context }
        delete context.parallel
        branches.push({ status: 'failed', error: { ...state, context } })
      } else branches.push({ status: 'failed', error: state })
    }
  }
  const parallel = { path, branches, ...(children.length && { children }) }
  const primary =
    errors.find((e) => e.kind === 'invariant') ?? (errors.length === 1 ? errors[0] : undefined)
  if (primary) return new EngineFault({ ...primary, context: { ...primary.context, parallel } })
  const kind = errors.every((e) => e.kind === 'rejection')
    ? 'rejection'
    : errors.every((e) => e.kind === 'cancelled')
      ? 'cancelled'
      : 'failure'
  return new EngineFault({
    code: 'parallel.failed',
    phase: 'runtime',
    kind,
    path,
    context: { parallel },
  })
}
