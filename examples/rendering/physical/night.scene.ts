/** The yard under its own lamps and a high moon. */
import { override, render } from '@everlight/rendering'
import { sceneHost, type RenderScene } from '@everlight/rendering/host'
import { autoExposure, probeHost, shadowHost } from '@everlight/rendering/features'
import { document } from './document'
export { groundAt as ground } from './ground'
import { camera, night } from './world'

/** From the camera to what it looks at, m. */
export const distance = 9.7

export default {
  // Metered on what the lamps reach: the black sky does not count, and night stays darker than day.
  document: render.define(
    'physical-night',
    document,
    override(autoExposure({ low: 0.5, high: 0.95, compensation: -1.7 })),
  ),
  world: night,
  camera: camera([1.2, 1.9, 9.6], [0, 0.7, 0], 0.9),
  size: [1920, 1080],
  modules: [sceneHost(), probeHost(), shadowHost()],
} satisfies RenderScene
