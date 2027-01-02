import { color, field, point, surface, type Point, type Surface } from '@everlight/rendering/material'

/** Dry sand with ripples that the wind has drawn across `wind`. */
export function sand(
  options: Readonly<{ wind?: readonly [number, number]; at?: Point; seed?: number }> = {},
): Surface {
  const { wind = [1, 0.25], at = point.world(), seed = 200 } = options
  const wander = field.multiply(field.fbm({ at, size: 0.7, octaves: 3, seed }), 0.9)
  const wave = field.waves({ direction: [wind[0], 0, wind[1]], length: 0.11, shift: wander, at })
  // Ripples have broad troughs and narrow crests, and fade where the wind did not reach.
  const crest = field.power(field.remap(wave, [-1, 1]), 1.6)
  const reach = field.remap(
    field.fbm({ at, size: 1.1, octaves: 2, seed: seed + 1 }),
    [-0.5, 0.3],
    [0.35, 1],
  )
  const dunes = field.fbm({ at, size: 0.8, octaves: 3, seed: seed + 2 })
  const grain = field.noise({ at, size: 0.0016, seed: seed + 3 })
  const relief = field.clamp(
    field.add(
      0.3,
      field.multiply(crest, reach, 0.45),
      field.multiply(dunes, 0.2),
      field.multiply(grain, 0.024),
    ),
  )
  return surface.of({
    color: color.scale(
      color.ramp(relief, [
        [0.2, color.hex('#a98a62')],
        [0.75, color.hex('#d2b58a')],
      ]),
      field.add(1, field.multiply(grain, 0.35)),
    ),
    roughness: 0.92,
    relief,
    depth: 0.022,
    occlusion: field.remap(relief, [0.2, 0.5], [0.8, 1]),
  })
}
