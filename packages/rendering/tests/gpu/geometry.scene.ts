/** A field of rocks and walls, drawn with every kind of culling. */
import { sceneHost, type RenderScene } from '../../src/host'
import { drawn, eye, rockField } from './geometry.world'

const world = rockField(20000)
export default {
  document: drawn(),
  world: {
    ...world,
    instances: [
      ...world.instances,
      { id: 'lamp', mesh: 'rock3', surface: 'lamp', position: [3, 1, 30], scale: 2 },
    ],
  },
  camera: eye([0, 3, 45], [0, 1, 0]),
  size: [960, 540],
  modules: [sceneHost()],
} satisfies RenderScene
