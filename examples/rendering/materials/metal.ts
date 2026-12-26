import {
  color,
  field,
  layer,
  point,
  shading,
  surface,
  type Point,
  type Surface,
} from '@everlight/rendering/material'

/** Brushed steel with fingerprints and scratches. */
export function steel(options: Readonly<{ at?: Point; seed?: number }> = {}): Surface {
  const { at = point.object(), seed = 400 } = options
  // Grooves run along x: long there, fine across.
  const grooves = field.fbm({
    at: point.stretch(at, [0.012, 1, 1]),
    size: 0.0016,
    octaves: 3,
    gain: 0.7,
    seed,
  })
  const smudges = field.fbm({ at, size: 0.12, octaves: 5, seed: seed + 1 })
  return surface.of({
    color: color.hex('#c3c1bd'),
    metallic: 1,
    roughness: field.add(
      0.3,
      field.multiply(field.smooth(smudges, 0, 0.5), 0.12),
      field.multiply(grooves, 0.05),
    ),
    relief: field.remap(grooves, [-1, 1]),
    depth: 0.00006,
    shading: shading.anisotropic(0.75, { axis: 'x', at }),
  })
}

/** Rust: loose, porous and brown. */
export function rust(options: Readonly<{ at?: Point; seed?: number }> = {}): Surface {
  const { at = point.object(), seed = 420 } = options
  const flakes = field.billow({ at, size: 0.03, octaves: 6, gain: 0.6, seed })
  const age = field.fbm({ at, size: 0.09, octaves: 4, seed: seed + 1 })
  return surface.of({
    color: color.ramp(field.add(flakes, field.multiply(age, 0.5)), [
      [0, color.hex('#3a1d12')],
      [0.4, color.hex('#7a3a18')],
      [0.8, color.hex('#b0602a')],
    ]),
    roughness: 0.92,
    relief: field.clamp(flakes),
    depth: 0.0015,
    occlusion: field.remap(flakes, [0, 0.4], [0.6, 1]),
  })
}

/** Steel that rusts in patches. `wear` is the share of the surface that is gone. Around a patch the
 * steel is stained first, then pitted, and only then covered. */
export function metal(options: Readonly<{ wear?: number; at?: Point; seed?: number }> = {}): Surface {
  const { wear = 0.3, at = point.object(), seed = 400 } = options
  const attack = field.fbm({ at, size: 0.3, octaves: 7, gain: 0.56, seed: seed + 40 })
  // The noise is close to normal, so shifting it by a constant sets the share.
  const reach = field.add(attack, (wear - 0.5) * 0.85)
  const stained = surface.with(surface.below(), {
    color: color.multiply(surface.color(surface.below()), [0.55, 0.3, 0.16]),
    roughness: 0.62,
    metallic: 0.45,
  })
  const pits = field.cells({ at, size: 0.007, seed: seed + 41 })
  // Pits get denser and wider towards the patch.
  const hole = field.subtract(
    field.multiply(field.remap(reach, [-0.16, 0.02]), 0.62),
    field.add(pits.distance, field.multiply(pits.random(), 0.35)),
  )
  const old = rust({ at, seed: seed + 20 })
  return surface.layers(
    steel({ at, seed }),
    layer(stained, field.multiply(field.smooth(reach, -0.3, 0.05), 0.85), { follow: 1, softness: 1 }),
    layer(old, field.smooth(hole, -0.05, 0.12), { follow: 0, softness: 0.5 }),
    layer(old, field.smooth(reach, -0.06, 0.1), { follow: 0, softness: 0.6, rise: 0.0003 }),
  )
}
