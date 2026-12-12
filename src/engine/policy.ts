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
