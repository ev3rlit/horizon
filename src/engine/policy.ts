import type { World } from './world.js'

// Limit extent independently of monitor DPI and keep the aspect ratio on resize.
export function rasterSize(width: number, height: number, scale: number, maximum: number) {
  const effective = Math.min(scale, maximum / Math.max(width, height))
  return [
    Math.max(1, Math.round(width * effective)),
    Math.max(1, Math.round(height * effective)),
  ] as const
}

export function quality(world: World, mode: 'draft' | 'full') {
  return {
    ...world,
    render: {
      ...world.render,
      ...(mode === 'draft'
        ? { bloom: 0, terrainCells: 192, resolution: 0.5 }
        : { bloom: 0.18, terrainCells: 384, resolution: 1 }),
    },
  }
}

// Reference output fixes the frame gate and pixel count, never re-seeds or
// regenerates the world. MSAA, lighting, grading and lens remain untouched.
export const reference = { width: 2592, height: 1080 } as const

// Keep the precision probe and both desktop hosts on the same frustum.
export const clipping = { near: 0.8, far: 60000 } as const

// Rebase once per cell crossing, not once per frame. The largest residual
// coordinate of the eye is 4096 m (float32 spacing at most 0.488 mm).
export const originCell = 8192
export function originAxis(value: number) {
  return Math.round(value / originCell) * originCell || 0
}
