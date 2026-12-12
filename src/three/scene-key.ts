import type { World } from '../engine/world'

// A parsed World uses the schema's stable key order. Omit only settings read
// on each draw (or by the editor). Any new field requires a rebuild by default.
export function sceneKey(world: World) {
  const { name, camera, environment, render, ...staticWorld } = world
  const { azimuth, elevation, wind, haze, clouds, ...lighting } = environment
  const { resolution, exposure, bloom, ...policy } = render
  return JSON.stringify([staticWorld, lighting, policy])
}
