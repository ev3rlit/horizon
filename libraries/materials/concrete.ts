import { color, field, point, surface, type Point, type Surface } from '@everlight/rendering/material'

/** Cracks run long and end. Finer ones leave them at a sharp angle on one side and taper out. */
function fissures(at: Point, seed: number) {
  // Coarse bends and a jagged edge, which stay far below the distance between two cracks.
  const wander = field.add(
    field.multiply(field.fbm({ at, size: 0.9, octaves: 3, seed }), 0.09),
    field.multiply(field.fbm({ at, size: 0.08, octaves: 5, gain: 0.62, seed: seed + 1 }), 0.011),
  )
  const jag = field.multiply(field.fbm({ at, size: 0.07, octaves: 5, gain: 0.62, seed: seed + 2 }), 0.03)
  const trunk = field.stripes({ at, direction: [0.88, 0.1, 0.47], spacing: 1.3, shift: wander, seed })
  // A slow noise along each crack opens it, narrows it and closes it.
  const along = field.fbm({ at, size: 0.8, octaves: 3, gain: 0.35, seed: seed + 3 })
  const open = field.remap(along, [-0.25, 0.3], [0, 0.0016])
  const twigs = field.stripes({
    at,
    direction: [0.42, 0.15, 0.89],
    spacing: 0.43,
    shift: jag,
    seed: seed + 4,
  })
  const side = field.multiply(
    trunk.distance,
    field.subtract(field.multiply(field.smooth(trunk.random(), 0.49, 0.51), 2), 1),
  )
  const reach = field.add(0.1, field.multiply(twigs.random(1), 0.28))
  const taper = field.multiply(
    field.smooth(side, -0.001, 0),
    field.clamp(field.invert(field.divide(side, reach))),
  )
  const branch = field.multiply(open, taper, field.smooth(twigs.random(2), 0.3, 0.32), 0.8)
  return field.maximum(
    field.line(trunk.distance, open, 0.0004),
    field.line(twigs.distance, branch, 0.0003),
  )
}

/** Cast concrete: cloudy stains, air holes, fine grain and a few hairline cracks. */
export function concrete(options: Readonly<{ at?: Point; seed?: number }> = {}): Surface {
  const { at = point.world(), seed = 500 } = options
  const clouds = field.fbm({ at, size: 0.5, octaves: 6, gain: 0.55, seed })
  const grain = field.fbm({ at, size: 0.003, octaves: 2, seed: seed + 1 })
  // Only some of the cells have a bubble, and each has its own size.
  const bubbles = field.cells({ at, size: 0.03, seed: seed + 2 })
  const radius = field.multiply(field.remap(bubbles.random(), [0.45, 1]), 0.13)
  const hole = field.smooth(field.subtract(bubbles.distance, radius), 0.02, -0.05)
  const holes = field.multiply(hole, field.remap(bubbles.random(), [0.45, 0.47]))
  const cracks = fissures(at, seed + 10)
  const relief = field.clamp(
    field.subtract(
      field.add(0.8, field.multiply(clouds, 0.1), field.multiply(grain, 0.03)),
      field.multiply(holes, 0.55),
      field.multiply(cracks, 0.4),
    ),
  )
  const tone = color.ramp(field.add(clouds, field.multiply(grain, 0.35)), [
    [-1, color.hex('#67655f')],
    [0, color.hex('#93918c')],
    [1, color.hex('#b5b2ab')],
  ])
  return surface.of({
    color: color.scale(
      tone,
      field.subtract(1, field.multiply(holes, 0.45), field.multiply(cracks, 0.65)),
    ),
    roughness: field.add(0.78, field.multiply(clouds, 0.12)),
    relief,
    depth: 0.006,
    occlusion: field.subtract(1, field.multiply(holes, 0.6), field.multiply(cracks, 0.5)),
  })
}
