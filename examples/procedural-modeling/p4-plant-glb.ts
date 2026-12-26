import type { EvaluatedModel } from '../../packages/engine/src/modeling/index.js'
import {
  exportModelGlb,
  type GlbLossKind,
  type ModelGlbOptions,
} from '../../packages/rendering/src/host/index.js'
import { posePlant } from './p4-plant.js'

/** Keep the editable source and static output separate. Require explicit approval to discard
 * each rig reference, weight table, brush and socket in the exported frame. */
export function exportPlantFrame(
  model: EvaluatedModel,
  tick: number,
  allowLoss: readonly GlbLossKind[],
) {
  const { artifact, sample } = posePlant(model, tick, tick, model.plan.revision)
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
  return exportModelGlb(artifact, {
    document: model.plan.source.id,
    outputRevision: tick,
    time: sample.time,
    quality: 'full',
    allowLoss,
    sourceFeatures,
  })
}
