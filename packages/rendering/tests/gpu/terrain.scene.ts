import { lookAt } from '../../src/scene/math'
import { mountains, terrainScene } from './terrain.kit'

const heights = mountains()
const eye = [-900, 760, 1300] as const
export default terrainScene({
  heights,
  camera: { position: eye, rotation: lookAt(eye, [100, 300, -400]), fov: 0.9, near: 0.1 },
})
