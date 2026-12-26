/** The one material of the range: rock, with scree, grass and snow where `cover` puts them. */
import { terrainMaterial } from '@everlight/rendering/features'
import {
  color,
  defineMaterial,
  field,
  layer,
  mask,
  point,
  shading,
  surface,
} from '@everlight/rendering/material'

const at = point.world()
const fbm = (size: number, octaves: number, seed: number, gain = 0.5) =>
  field.fbm({ at, size, octaves, seed, gain })

/** Rock from ledges tens of metres long down to grain. */
const bend = (seed: number) => field.multiply(fbm(70, 4, seed), 16)
const bent = point.warp(at, [bend(1), bend(2), bend(3)])
const strata = field.ridged({
  at: point.stretch(bent, [0.22, 1.5, 0.22]),
  size: 22,
  octaves: 9,
  gain: 0.44,
  seed: 4,
})
const blocks = field.ridged({ at: bent, size: 34, octaves: 10, gain: 0.45, seed: 5 })
const ledges = field.clamp(
  field.add(
    field.multiply(strata, 0.5),
    field.multiply(blocks, 0.5),
    field.multiply(fbm(2.5, 9, 8, 0.58), 0.016),
  ),
)
const stain = fbm(160, 6, 6, 0.6)
const rock = surface.of({
  color: color.multiply(
    color.ramp(ledges, [
      [0.25, color.hex('#4d4a47')],
      [0.55, color.hex('#7b766f')],
      [0.8, color.hex('#9b958b')],
    ]),
    color.mix(color.rgb(1, 1, 1), color.rgb(1.1, 0.92, 0.76), field.smooth(stain, -0.1, 0.5)),
  ),
  roughness: 0.88,
  relief: ledges,
  depth: 9,
  occlusion: field.multiply(mask.slot('cover.sky'), field.remap(ledges, [0.2, 0.6], [0.6, 1])),
})

/** Loose stones: rounded blocks with smaller ones in their gaps. */
const uneven = field.multiply(fbm(0.5, 5, 17, 0.6), 0.1)
const heap = point.warp(at, [uneven, uneven, uneven])
const stones = field.cells({ at: heap, size: 0.8, seed: 14 })
const chips = field.cells({ at: heap, size: 0.2, seed: 15 })
const dome = (edge: typeof stones.edge) =>
  field.curve(edge, [
    [0, 0],
    [0.06, 0.45],
    [0.2, 0.85],
    [0.4, 1],
  ])
const rubble = field.clamp(
  field.add(
    field.multiply(dome(stones.edge), field.remap(stones.random(), [0, 1], [0.2, 0.7])),
    field.multiply(dome(chips.edge), 0.2),
    field.multiply(fbm(0.3, 6, 18, 0.6), 0.06),
  ),
)
const scree = surface.of({
  color: color.scale(
    color.ramp(stones.random(1), [
      [0, color.hex('#6a655e')],
      [0.6, color.hex('#8d877d')],
      [1, color.hex('#a39a8c')],
    ]),
    field.remap(fbm(45, 6, 16), [-1, 1], [0.75, 1.2]),
  ),
  roughness: 0.92,
  relief: rubble,
  depth: 0.35,
  occlusion: field.multiply(mask.slot('cover.sky'), field.remap(rubble, [0, 0.4], [0.5, 1])),
})

/** Turf in tufts, green where water is and straw where it is dry. */
const tufts = field.clamp(
  field.remap(field.add(fbm(1.6, 7, 24, 0.6), field.multiply(fbm(14, 3, 25), 0.5)), [-1.2, 1.2]),
)
const lush = field.clamp(
  field.add(mask.slot('environment.moisture'), field.multiply(fbm(90, 6, 26, 0.6), 0.45)),
)
const turf = surface.of({
  color: color.scale(
    color.ramp(lush, [
      [0, color.hex('#7a6d43')],
      [0.4, color.hex('#63682f')],
      [0.9, color.hex('#3c4d1f')],
    ]),
    field.remap(tufts, [0.2, 0.8], [0.65, 1.2]),
  ),
  roughness: 0.93,
  relief: tufts,
  depth: 0.3,
  occlusion: mask.slot('cover.sky'),
  shading: shading.subsurface(0.25),
})

/** Old snow with ripples of the wind. */
const drifts = field.clamp(
  field.remap(
    field.add(
      fbm(26, 4, 34),
      field.multiply(
        field.fbm({ at: point.stretch(at, [1, 1, 0.3]), size: 1.3, octaves: 4, seed: 35 }),
        0.12,
      ),
    ),
    [-1.2, 1.2],
  ),
)
const snow = surface.of({
  color: color.hex('#eceff3'),
  roughness: 0.75,
  relief: drifts,
  depth: 1.2,
  occlusion: mask.slot('cover.sky'),
  shading: shading.subsurface(0.5),
})

const below = surface.below()
const level = surface.facing(below)
/** Masks of 8 m are broken up by the relief below them, so no edge shows the size of a sample. */
const broken = (share: ReturnType<typeof mask.slot>, seed: number) =>
  field.smooth(
    field.add(
      share,
      field.multiply(fbm(24, 8, seed, 0.6), 0.28),
      field.multiply(field.subtract(0.5, surface.relief(below)), 0.35),
    ),
    0.38,
    0.62,
  )
export const ground = terrainMaterial(
  defineMaterial(
    'range',
    surface.layers(
      rock,
      layer(scree, field.smooth(field.add(level, field.multiply(fbm(60, 7, 11), 0.12)), 0.76, 0.86), {
        follow: 0.1,
      }),
      layer(turf, broken(mask.slot('cover.plants'), 12), { follow: 0.15 }),
      layer(snow, broken(mask.slot('cover.snow'), 13), { follow: 0.12 }),
    ),
  ),
)
