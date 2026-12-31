/** Read ordered dependencies and provenance from detached animation traces. @module */
import type { AnimationPlan } from 'everlight-engine/animation'
export type Trace = Pick<AnimationPlan, 'source' | 'order' | 'outputs' | 'nodes'>
/** Collect the required calls for one output in evaluation order. */
export function dependencies(plan: Trace, output: string) {
  const ref = plan.source.outputs[output]
  if (!Object.hasOwn(plan.source.outputs, output)) throw RangeError('inspect.output')
  const required = new Set([ref.from])
  for (const n of [...plan.nodes].reverse())
    if (required.has(n.id)) {
      for (const s of Object.values(n.inputs)) if ('from' in s.ref) required.add(s.ref.from)
    }
  return plan.order.filter((id) => required.has(id))
}
/** Reconstruct call paths and definition revisions from a detached plan trace. */
export function provenance(plan: Trace, output: string) {
  const ids = new Set(dependencies(plan, output))
  return structuredClone(
    plan.nodes
      .filter((n) => ids.has(n.id))
      .map((n) => ({ source: plan.source.id, library: plan.source.library, ...n })),
  )
}
