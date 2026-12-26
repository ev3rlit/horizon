import type { ModelingPlan } from '../../packages/engine/src/modeling/source.js'
import original from '../../docs/features/procedural-modeling/armor.source.json' with { type: 'json' }

/** Independent copies of the fixture, sharing the same IDs across all three authoring stages. */
export function armorSource(stage: 'query' | 'reference' | 'edited' = 'edited', width = 10) {
  const source = structuredClone(original)
  const ids = ['plate', 'port', 'starboard', 'roof']
  source.program.compose = source.program.compose.filter(({ options: { id } }) =>
    stage === 'query' ? ids.includes(id) : stage === 'edited' || id !== 'trim',
  )
  for (const { options } of source.program.compose) {
    if (options.id === 'plate') options.width = width
    if (stage !== 'edited' && options.input === 'trim') options.input = 'port'
  }
  if (stage === 'query') source.outputs = ['port', 'starboard']
  return source
}

type ArmorCall = Pick<ModelingPlan['calls'][number], 'step' | 'path'>

/** Project requirement. The rim is a valid output, but this lid raises only the inner face. */
export function checkArmorLift(plan: { calls: readonly ArmorCall[] }) {
  const lift = plan.calls.find(({ step }) => step.options.id === 'lift')
  if (lift?.step.use !== 'face.extrude@1')
    return { code: 'armor.missingLift', path: ['program', 'compose'] }
  const { faces } = lift.step.options
  if (faces.from !== 'border' || faces.output !== 'inner')
    return {
      code: 'armor.innerOnly',
      path: [...lift.path, 'faces', faces.from !== 'border' ? 'from' : 'output'],
      expected: { from: 'border', output: 'inner' },
      actual: faces,
    }
}
