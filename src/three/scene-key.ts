import type { World } from '../engine/world'
import { elevationShape } from '../engine/pigments'
function waterKey(water: World['water']) {
  if (!water) return null
  const { current, ripples, sediment, color, shoreDepth, ...rest } = water
  return [rest, !!sediment, shoreDepth !== undefined]
}

// A parsed World uses the schema's stable key order. Omit only settings read
// on each draw (or by the editor). Any new field requires a rebuild by default.
// Scanned terrain and aeolian transport already use the daylight shader.
// Its first intensity override must stay as cheap as subsequent edits.
export function sceneKey(world: World, scanned = false) {
  const { name, camera, bookmarks, environment, render, terrain, water, ...staticWorld } = world
  const {
    weathering,
    cover,
    wetness,
    snowLine,
    snowDrift,
    strata,
    high,
    rock,
    elevation: relief,
    ...land
  } = terrain
  const {
    azimuth,
    elevation,
    wind,
    haze,
    mist,
    clouds,
    cloudBase,
    lighting: power,
    ...lighting
  } = environment
  const { resolution, exposure, bloom, ...policy } = render
  return JSON.stringify([
    staticWorld,
    waterKey(water),
    land,
    elevationShape(relief),
    relief?.piedmont?.pebbles,
    relief?.piedmont?.scarps,
    lighting,
    scanned || relief?.dunes?.transport ? null : !!power,
    policy,
    terrain.profile === 'tundra' ? null : snowLine,
    snowDrift !== undefined,
    weathering !== undefined,
    !!strata,
  ])
}

// These are the inputs captured by the TSL factory and static objects.
// The noise texture is refilled in place when the seed changes.
export function materialKey(world: World, scanned = false) {
  const {
    terrain: { profile, snowLine },
    architecture: { alloy, trim, signal },
    environment: { sun, zenith, horizon },
    water,
  } = world
  return JSON.stringify([
    profile,
    world.terrain.elevation?.focus,
    world.terrain.elevation?.biome,
    world.terrain.elevation?.trail?.points,
    world.terrain.elevation?.trail?.width,
    !!world.terrain.elevation?.dunes,
    !!world.terrain.elevation?.piedmont,
    !!world.terrain.elevation?.piedmont?.inset,
    !!world.terrain.elevation?.piedmont?.scarps?.length,
    world.terrain.ledges?.face,
    world.terrain.elevation?.dunes?.heading,
    !!world.terrain.elevation?.dunes?.transport,
    world.terrain.elevation?.dunes?.bankHeight !== undefined,
    world.terrain.elevation?.dunes?.playaLevel,
    world.terrain.weathering !== undefined,
    profile === 'desert' ? world.meadows?.[0]?.center : null,
    profile === 'tundra' ? null : snowLine,
    world.terrain.snowDrift !== undefined,
    !!world.terrain.strata,
    alloy,
    trim,
    signal,
    sun,
    zenith,
    horizon,
    world.environment.skylight,
    scanned || world.terrain.elevation?.dunes?.transport ? null : !!world.environment.lighting,
    waterKey(water),
    !!world.rocks?.length,
    !!world.meadows?.length,
    !!world.groundCover,
    world.render.passes,
    world.render.rockDetail,
  ])
}
