import { modelWorld, exportModelGlb } from '../../../packages/rendering/src/scene/index.js'
import type { ModelArtifact } from '../../../packages/engine/src/modeling/index.js'
import { unwrap } from './project.js'

/** A static delivery copy. Retain the recipe, calls and assets for editing. */
export function snapshot(document: string, artifact: ModelArtifact) {
  const paint = () => ({ program: 'standard', metallic: 0.12, roughness: 0.48 }) as const
  const world = modelWorld(artifact, { id: document, paint })
  const file = unwrap(
    exportModelGlb(artifact, {
      document,
      outputRevision: artifact.revision,
      time: 0,
      quality: 'full',
      paint,
      placement: (item) => [item.part],
      allowLoss: ['calls', 'history', 'selection', 'polygons', 'corners'],
    }),
  )
  return { artifact, world, file }
}
