/** Looks at a sun that is large enough for half floats, in front of a black sky. */
import { boxMesh, type RenderScene } from '../../src/host'
import { feature } from '../../src/index'
import base, { emptyWorld } from './lighting-numbers.scene'
import { lit } from './lighting.world'

export const [illuminance, angularRadius, fov, width] = [100, 0.05, 0.3, 256]
export default {
  ...base,
  document: lit('lighting.disc', feature('test.sky', { category: 'sky', description: 'Black.' })),
  world: {
    ...emptyWorld,
    // Behind the camera, only so that the world is not empty.
    meshes: [boxMesh('box', 1)],
    surfaces: [
      { id: 'grey', program: 'standard', baseColor: [0.5, 0.5, 0.5, 1], roughness: 1, metallic: 0 },
    ],
    instances: [{ id: 'box', mesh: 'box', surface: 'grey', position: [0, 0, 9] }],
    lights: [
      {
        ...{ kind: 'directional', id: 'sun', direction: [0, 0, 1], color: [1, 1, 1] },
        ...{ illuminance, angularRadius },
      },
    ],
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov, near: 0.1 },
  size: [width, width],
} satisfies RenderScene
