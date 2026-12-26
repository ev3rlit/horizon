/** Steel, paint, moss and wet stone from arm's length. */
import { sceneHost, type RenderScene } from '@everlight/rendering/host'
import { probeHost, shadowHost } from '@everlight/rendering/features'
import { document } from './document'
export { groundAt as ground } from './ground'
import { camera, day } from './world'

/** From the camera to what it looks at, m. */
export const distance = 3.8

export default {
  document,
  world: day,
  camera: camera([2.5, 0.95, 4.2], [0.9, 0.32, 0.8], 0.7),
  size: [1920, 1080],
  modules: [sceneHost(), probeHost(), shadowHost()],
} satisfies RenderScene
