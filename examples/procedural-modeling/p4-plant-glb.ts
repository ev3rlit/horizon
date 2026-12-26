import type { EvaluatedModel } from '../../packages/engine/src/modeling/index.js'
import { exportModelGlb, type GlbLossKind } from '../../packages/rendering/src/host/index.js'
import { staticFrameFeatures } from './glb-features.js'
import { posePlant } from './p4-plant.js'

/** Keep the editable source and static output separate. Require explicit approval to discard
 * each rig reference, weight table, brush and socket in the exported frame. */
export function exportPlantFrame(
  model: EvaluatedModel,
  tick: number,
  allowLoss: readonly GlbLossKind[],
) {
  const { artifact, sample } = posePlant(model, tick, tick, model.plan.revision)
  return exportModelGlb(artifact, {
    document: model.plan.source.id,
    outputRevision: tick,
    time: sample.time,
    quality: 'full',
    allowLoss,
    sourceFeatures: staticFrameFeatures(model),
  })
}
