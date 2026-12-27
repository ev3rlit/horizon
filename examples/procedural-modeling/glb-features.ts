import type { EvaluatedModel } from '../../packages/engine/src/modeling/index.js'
import type { ModelGlbOptions } from '../../packages/rendering/src/host/index.js'

/** Report editable source features that cannot travel in a static frame. */
export function staticFrameFeatures(model: EvaluatedModel) {
  const sourceFeatures: NonNullable<ModelGlbOptions['sourceFeatures']>[number][] = []
  for (const { step } of model.plan.calls) {
    const { id } = step.options
    if (step.use === 'part.skin@1') {
      for (const item of ['rig', 'weights'] as const) {
        const { asset, version } = step.options[item]
        sourceFeatures.push({ item, path: [id, item, asset, version] })
      }
    } else if (step.use === 'part.sculpt@1') sourceFeatures.push({ item: 'sculpt', path: [id] })
  }
  for (const part of model.parts)
    for (const name of Object.keys(part.deformation?.attachments ?? {}))
      sourceFeatures.push({ item: 'attachment', path: [part.id, name] })
  for (const volume of model.volumeReports ?? [])
    for (const loss of volume.losses)
      sourceFeatures.push({ item: 'upstream', path: [volume.call, loss.item] })
  return sourceFeatures
}
