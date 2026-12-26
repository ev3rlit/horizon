/** Two bumpy walls with lamps behind them. The left one casts shadows, the right one does not, so
 * only its bumps may catch light on the side of the camera. */
import { defineMaterial, localShadows, shadowHost } from '../../src/features'
import { sceneHost, type RenderScene } from '../../src/host'
import { field, surface } from '../../src/features/material/index'
import { boxMesh } from '../../src/scene'
import { emptyWorld } from './lighting-numbers.scene'
import { lit } from './lighting.world'

const wall = (x: number, castShadow: boolean) => ({
  ...{ id: `wall ${x}`, mesh: 'wall', surface: 'bumpy', castShadow },
  position: [x, 0, -0.15] as const,
  scale: [2, 2, 0.3] as const,
})
const lamp = (x: number) => ({
  ...{ kind: 'point' as const, id: `lamp ${x}`, position: [x, 1.4, -0.4] as const },
  ...{ color: [1, 1, 1] as const, candela: 100, range: 8 },
})

export default {
  document: lit(
    'lighting.leak',
    localShadows(),
    defineMaterial(
      'bumpy',
      surface.of({ relief: field.fbm({ size: 0.2, octaves: 2 }), depth: 0.1, roughness: 0.8 }),
    ),
  ),
  world: {
    ...emptyWorld,
    meshes: [boxMesh('wall', 1)],
    surfaces: [{ id: 'bumpy', program: 'bumpy' }],
    instances: [wall(-1.2, true), wall(1.2, false)],
    lights: [lamp(-1.2), lamp(1.2)],
  },
  camera: { position: [0, 0, 3], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [512, 256],
  modules: [sceneHost(), shadowHost()],
} satisfies RenderScene
