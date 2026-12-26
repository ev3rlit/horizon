import type { ModelStep } from './source.js'

/** Direct authored references in evaluation order, shared by invalidation and edit previews. */
export function modelDependencies(step: ModelStep) {
  const refs: string[] = []
  const o = step.options
  if ('input' in o) refs.push(o.input)
  if ('faces' in o && 'from' in o.faces) refs.push(o.faces.from)
  if (step.use === 'shape.box@1')
    for (const v of [step.options.width, step.options.height, step.options.depth])
      if (typeof v !== 'number') refs.push(v.from)
  if (step.use === 'distance.combine@1') refs.push(step.options.left, step.options.right)
  return refs
}
