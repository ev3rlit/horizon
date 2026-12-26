/** Spheres of growing roughness and metallic under a sky and the sun. */
import { sceneHost, type RenderScene } from '../../src/host'
import { lit, sphereCamera, sphereWorld, testSky } from './lighting.world'

export default {
  document: lit('lighting.spheres', testSky),
  world: sphereWorld(),
  camera: sphereCamera,
  size: [1280, 720],
  modules: [sceneHost()],
} satisfies RenderScene
