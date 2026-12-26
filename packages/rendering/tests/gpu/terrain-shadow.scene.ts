/** The view of the shadow test, to look at. */
import { sampleRaster } from '../../src/features'
import { lookAt } from '../../src/scene/math'
import { mountains, terrainScene } from './terrain.kit'

const heights = mountains()
const eye = [100, sampleRaster(heights, 100, 2500) + 900, 2500] as const
export default terrainScene({
  heights,
  sun: [-0.6, -0.4, -0.35],
  camera: { position: eye, rotation: lookAt(eye, [0, 0, 0]), fov: 0.9, near: 0.1 },
})
