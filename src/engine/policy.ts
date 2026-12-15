import type { World } from './world.js'

// Limit extent independently of monitor DPI and keep the aspect ratio on resize.
export function rasterSize(width: number, height: number, scale: number, maximum: number) {
  const effective = Math.min(scale, maximum / Math.max(width, height))
  return [
    Math.max(1, Math.round(width * effective)),
    Math.max(1, Math.round(height * effective)),
  ] as const
}

// Terrain tessellation also changes the actual contact surface of the rocks.
// Keep it in the generation controls. Preview changes must retain every pose.
const presets = {
  draft: { bloom: 0, resolution: 0.5 },
  balanced: { bloom: 0, resolution: 0.75 },
  full: { bloom: 0.18, resolution: 1 },
} as const

export function quality(world: World, mode: keyof typeof presets) {
  return { ...world, render: { ...world.render, ...presets[mode] } }
}
export function qualityMode({ resolution, bloom }: World['render']) {
  for (const mode of ['draft', 'balanced', 'full'] as const) {
    if (resolution === presets[mode].resolution && bloom === presets[mode].bloom) return mode
  }
  return 'custom'
}

// Reference output fixes the frame gate and pixel count, never re-seeds or
// regenerates the world. MSAA, lighting, grading and lens remain untouched.
export const reference = { width: 2592, height: 1080 } as const

// Upper bound for perspective magnification inside the image gate.
// Multiply by a world-space diameter and divide by a lower bound on the
// camera distance to obtain a conservative span in pixels. A draft keeps
// the reference height, so changing preview scale cannot thin the meadow.
export function projectionScale(fov: number, aspect: number, rasterHeight: number) {
  const t = Math.tan((fov * Math.PI) / 360)
  const focal = Math.max(reference.height, rasterHeight) / (2 * t)
  return focal * (1 + (1 + aspect * aspect) * t * t)
}

// Keep the precision probe and both desktop hosts on the same frustum.
export const clipping = { near: 0.8, far: 60000 } as const

// Low survey cameras can be within a metre of a sloping bank or the
// sand. Leave more precision for GPUs without floating-point reverse Z.
export function cameraNear(world: World, reversed: boolean, nearbyScans = false) {
  return world.terrain.elevation?.dunes?.transport || nearbyScans
    ? reversed
      ? 0.12
      : 0.23
    : clipping.near
}

// The ray pass currently owns opaque terrain and clasts. Reflected
// water and emissive architectural elements require separate paths.
export function canTraceTerrain({ terrain: t, water, architecture }: World) {
  const survey = t.profile === 'tundra' && (!t.elevation?.biome || t.elevation.biome === 'grassland')
  return !water && !architecture.features.length && (!!t.elevation?.dunes?.transport || survey)
}

// Rebase once per cell crossing, not once per frame. The largest residual
// coordinate of the eye is 4096 m (float32 spacing at most 0.488 mm).
export const originCell = 8192
export function originAxis(value: number) {
  return Math.round(value / originCell) * originCell || 0
}
