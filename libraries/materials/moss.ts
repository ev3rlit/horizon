import {
  color,
  field,
  point,
  shading,
  surface,
  type Point,
  type Surface,
} from '@everlight/rendering/material'

/** Cushions of moss with fine fronds. Light scatters inside. */
export function moss(options: Readonly<{ at?: Point; seed?: number }> = {}): Surface {
  const { at = point.world(), seed = 100 } = options
  // Uneven cushions: the noise bends them until no two have the same outline.
  const bend = (salt: number) =>
    field.multiply(field.fbm({ at, size: 0.05, octaves: 3, gain: 0.6, seed: seed + salt }), 0.03)
  const bent = point.warp(at, [bend(4), bend(5), bend(6)])
  // Large and small cushions grow in different places, and each has a height of its own.
  const cushion = (size: number, salt: number) => {
    const cells = field.cells({ at: bent, size, seed: seed + salt })
    const dome = field.clamp(field.invert(field.power(cells.distance, 1.8)))
    return field.multiply(dome, field.remap(cells.random(), [0, 1], [0.45, 1.1]))
  }
  const crowd = field.fbm({ at, size: 0.16, octaves: 2, seed: seed + 8 })
  const dome = field.mix(cushion(0.12, 0), cushion(0.045, 9), field.smooth(crowd, -0.15, 0.2))
  const clumps = field.fbm({ at, size: 0.2, octaves: 4, seed: seed + 1 })
  // Shoots are stars of thin leaflets seen from above: ridges that run towards each tip.
  const shoots = field.cells({ at: point.stretch(bent, [1, 0.45, 1]), size: 0.008, seed: seed + 2 })
  const leaflets = field.ridged({
    at: point.stretch(at, [1, 0.35, 1]),
    size: 0.0045,
    octaves: 3,
    gain: 0.6,
    seed: seed + 11,
  })
  // Not all shoots are equally long, and dense tufts stand above thin ones.
  const tuft = field.fbm({ at, size: 0.025, octaves: 3, seed: seed + 10 })
  const tips = field.multiply(
    field.add(
      field.multiply(
        field.invert(shoots.distance),
        field.add(0.3, field.multiply(shoots.random(), 0.4)),
      ),
      field.multiply(leaflets, 0.65),
    ),
    field.add(0.75, field.multiply(tuft, 0.5)),
  )
  const fuzz = field.fbm({ at, size: 0.012, octaves: 3, gain: 0.6, seed: seed + 7 })
  const relief = field.clamp(
    field.add(
      -0.02,
      field.multiply(dome, 0.5),
      field.multiply(clumps, 0.22),
      field.multiply(tips, 0.4),
      field.multiply(fuzz, 0.12),
    ),
  )
  const age = field.fbm({ at, size: 0.35, octaves: 3, seed: seed + 3 })
  const tone = color.ramp(relief, [
    [0.1, color.hex('#23240f')],
    [0.4, color.hex('#454f1b')],
    [0.7, color.hex('#74803a')],
    [0.95, color.hex('#a3aa5c')],
  ])
  const body = surface.of({
    color: color.mix(tone, color.multiply(tone, [1.5, 1.05, 0.6]), field.smooth(age, 0, 0.6)),
    roughness: 0.95,
    relief,
    depth: 0.018,
    occlusion: field.remap(relief, [0.05, 0.6], [0.35, 1]),
    shading: shading.subsurface(0.45),
  })
  // Seen at a flat angle, the light tips hide the dark ground between them.
  const haze = field.multiply(field.power(surface.grazing(body), 2.5), 0.55)
  return surface.with(body, {
    color: color.mix(surface.color(body), color.hex('#a9b26a'), haze),
  })
}
