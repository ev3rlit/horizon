import {
  color,
  field,
  layer,
  point,
  surface,
  type Point,
  type Surface,
} from '@everlight/rendering/material'

/** Pebbles of one size, each with its own height, tone and polish. */
function pebbles(at: Point, size: number, seed: number): Surface {
  const uneven = field.multiply(
    field.fbm({ at, size: size * 0.6, octaves: 3, seed: seed + 1 }),
    size * 0.12,
  )
  const stones = field.cells({ at: point.warp(at, [uneven, 0, uneven]), size, jitter: 0.85, seed })
  // The lead over the next stone rises from the gaps, so this rounds the edge and flattens the top.
  const dome = field.curve(stones.edge, [
    [0, 0],
    [0.04, 0.3],
    [0.12, 0.66],
    [0.24, 0.9],
    [0.4, 1],
  ])
  const pits = field.fbm({ at, size: size * 0.25, octaves: 4, seed: seed + 2 })
  const relief = field.clamp(
    field.multiply(
      dome,
      field.add(0.62, field.multiply(stones.random(1), 0.32), field.multiply(pits, 0.05)),
    ),
  )
  const tone = color.ramp(stones.random(2), [
    [0, color.hex('#4b4a4a')],
    [0.35, color.hex('#7d7a74')],
    [0.7, color.hex('#9c9080')],
    [0.9, color.hex('#8f6f58')],
    [1, color.hex('#c9c4ba')],
  ])
  return surface.of({
    color: color.scale(tone, field.add(0.95, field.multiply(pits, 0.35))),
    roughness: field.remap(stones.random(3), [0, 1], [0.55, 0.85]),
    relief,
    depth: size * 0.55,
    occlusion: field.remap(relief, [0, 0.55], [0.15, 1]),
  })
}

/** Large pebbles with small ones and grit in the gaps. */
export function gravel(options: Readonly<{ size?: number; at?: Point; seed?: number }> = {}): Surface {
  const { size = 0.07, at = point.world(), seed = 300 } = options
  const large = pebbles(at, size, seed)
  const small = surface.with(pebbles(at, size * 0.32, seed + 10), {
    occlusion: 0.6,
  })
  const gaps = field.smooth(surface.relief(surface.below()), 0.34, 0.2)
  return surface.layers(large, layer(small, gaps, { follow: 0.2, softness: 0.1 }))
}
