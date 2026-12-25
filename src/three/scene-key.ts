import type { World } from '../../packages/engine/src/world'
import { elevationShape } from '../../packages/engine/src/pigments'
function waterKey(water: World['water']) {
  if (!water) return null
  const { current, ripples, sediment, color, shoreDepth, extinction, ...rest } = water
  return [rest, !!sediment, shoreDepth !== undefined]
}

// A parsed World uses the schema's stable key order. Omit only settings read
// on each draw (or by the editor). Any new field requires a rebuild by default.
export function sceneKey(world: World) {
  const { name, camera, bookmarks, simulation, environment, render, terrain, water, ...staticWorld } = world
  const {
    cover,
    wetness,
    materialLayers,
    weathering,
    snowLine,
    snowDrift,
    strata,
    high,
    rock,
    elevation: relief,
    ...land
  } = terrain
  const { azimuth, elevation, wind, haze, mist, clouds, cloudBase, ...lighting } = environment
  const { resolution, exposure, bloom, rockPixelError, ...policy } = render
  return JSON.stringify([
    staticWorld,
    waterKey(water),
    land,
    elevationShape(relief),
    relief?.alpine?.turfDepth !== undefined,
    lighting,
    policy,
    rockPixelError !== undefined,
    relief ? null : snowLine,
    weathering !== undefined,
    snowDrift !== undefined,
    !!strata,
  ])
}

// These are the inputs captured by the TSL factory and static objects.
// The noise texture is refilled in place when the seed changes.
export function materialKey(world: World) {
  const {
    terrain: { profile, snowLine },
    architecture: { alloy, trim, signal },
    environment: { sun, zenith, horizon },
    water,
  } = world
  return JSON.stringify([
    profile,
    world.projection,
    world.terrain.elevation?.focus,
    world.terrain.elevation?.alpine ? [world.terrain.elevation.id, world.seed] : null,
    world.terrain.elevation?.alpine?.turfDepth !== undefined,
    world.terrain.elevation?.alpine?.woodland,
    world.terrain.elevation?.alpine?.trail,
    !!world.terrain.elevation?.dunes,
    world.terrain.elevation?.dunes?.heading,
    world.terrain.elevation?.dunes?.playaLevel,
    world.terrain.elevation ? null : snowLine,
    world.terrain.weathering !== undefined,
    world.terrain.snowDrift !== undefined,
    !!world.terrain.strata,
    alloy,
    trim,
    signal,
    sun,
    zenith,
    horizon,
    waterKey(water),
    !!world.rocks?.length,
    !!world.meadows?.length,
    profile === 'desert' ? world.meadows?.[0]?.center : null,
    profile === 'tundra' && (world.terrain.weathering !== undefined || world.terrain.elevation?.alpine)
      ? world.rocks?.[0]?.center
      : null,
    world.render.materialStreaming,
    world.render.coast,
    profile === 'coast' ? [world.seed,world.terrain.relief,world.terrain.valley,world.terrain.frequency,world.render.terrainCells] : null,
    world.render.passes,
    world.render.passes?.layeredMaterials
      ? world.terrain.elevation?.alpine?.bench?.course?.heading
      : null,
    world.render.virtualGeometry,
    world.render.rockPixelError !== undefined,
  ])
}
