/** Three hundred lamps at night, sorted into clusters. */
import { clusteredLights } from '../../src/features'
import { sceneHost, type RenderScene } from '../../src/host'
import { lampCamera, lampWorld } from './lighting-lamps.world'
import { lit } from './lighting.world'

export default {
  document: lit('lighting.lamps', clusteredLights({ lights: 512 })),
  world: lampWorld(),
  camera: lampCamera,
  size: [1280, 720],
  modules: [sceneHost()],
} satisfies RenderScene
