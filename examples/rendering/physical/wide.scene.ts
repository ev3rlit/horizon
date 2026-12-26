/** The whole yard across the stream, shortly after sunrise. */
import { sceneHost, type RenderScene } from '@everlight/rendering/host'
import { probeHost, shadowHost } from '@everlight/rendering/features'
import { document } from './document'
export { groundAt as ground } from './ground'
import { camera, day } from './world'

/** From the camera to what it looks at, m. */
export const distance = 12.6

export default {
  document,
  world: day,
  camera: camera([1.5, 2.1, 12.5], [-0.4, 0.6, 0], 0.86),
  size: [1920, 1080],
  modules: [sceneHost(), probeHost(), shadowHost()],
} satisfies RenderScene
