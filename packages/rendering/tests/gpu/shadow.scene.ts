/** Shapes in the sun, for pictures and for the comparison with cast rays. */
import { cascadedShadows, contactShadows, shadowMask } from '../../src/features'
import type { RenderScene } from '../../src/host'
import { modules, probe, shadowDocument } from './shadow.kit'
import { camera, shapeWorld } from './shadow.world'

export default {
  document: shadowDocument(
    'shadow',
    cascadedShadows({ lod: 'finest' }),
    shadowMask(),
    contactShadows(),
    probe,
  ),
  world: shapeWorld(),
  camera: camera(),
  size: [1280, 720],
  modules,
} satisfies RenderScene
