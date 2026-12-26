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
