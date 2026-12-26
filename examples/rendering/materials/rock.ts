import {
  color,
  field,
  mask,
  point,
  surface,
  type Point,
  type Surface,
} from '@everlight/rendering/material'

/** Weathered layered rock: broad bulges, ledges along the strata, cracks and grain. */
export function rock(options: Readonly<{ at?: Point; seed?: number }> = {}): Surface {
  const { at = point.world(), seed = 0 } = options
  const bend = (salt: number) =>
    field.multiply(field.fbm({ at, size: 0.7, octaves: 2, seed: seed + salt }), 0.12)
  const bent = point.warp(at, [bend(1), bend(2), bend(3)])

  const bulges = field.fbm({ at: bent, size: 0.5, octaves: 9, gain: 0.52, seed })
  // Strata are thin in height and long to the sides.
  const strata = field.ridged({
    at: point.stretch(bent, [0.25, 1.7, 0.25]),
    size: 0.2,
    octaves: 7,
    gain: 0.55,
    seed: seed + 4,
  })
  // Rock breaks along planes: large blocks, and chips on their faces.
  const jag = (salt: number) =>
    field.multiply(field.fbm({ at, size: 0.06, octaves: 4, seed: seed + salt }), 0.012)
  const broken = point.warp(point.stretch(bent, [1, 1.5, 1]), [jag(8), jag(9), jag(10)])
  const blocks = field.cells({ at: broken, size: 0.3, seed: seed + 5 })
  const chips = field.cells({ at: broken, size: 0.08, seed: seed + 12 })
  const crumbs = field.fbm({ at, size: 0.02, octaves: 4, gain: 0.6, seed: seed + 13 })
  const open = mask.noise({ at, size: 0.5, octaves: 3, share: 0.4, softness: 0.5, seed: seed + 11 })
  const crack = field.multiply(field.smooth(blocks.edge, 0.025, 0), open)
  const relief = field.clamp(
    field.subtract(
      field.add(
        -0.26,
        field.multiply(bulges, 0.26),
        field.multiply(strata, 0.24),
        field.multiply(blocks.facet(), 0.75),
        field.multiply(chips.facet(), 0.32),
        field.multiply(crumbs, 0.035),
      ),
      field.multiply(crack, 0.16),
    ),
  )

  const stain = field.fbm({ at: bent, size: 0.9, octaves: 5, seed: seed + 6 })
  const grain = field.noise({ at, size: 0.006, seed: seed + 7 })
  const tone = color.ramp(field.add(relief, field.multiply(grain, 0.12)), [
    [0.15, color.hex('#3b3733')],
    [0.45, color.hex('#6e6860')],
    [0.62, color.hex('#8b857a')],
    [0.9, color.hex('#a39c8f')],
  ])
  return surface.of({
    color: color.mix(tone, color.multiply(tone, [1.12, 0.86, 0.62]), field.smooth(stain, 0.05, 0.5)),
    roughness: field.add(0.82, field.multiply(grain, 0.08)),
    relief,
    depth: 0.09,
    occlusion: field.remap(relief, [0.1, 0.5], [0.35, 1]),
  })
}
