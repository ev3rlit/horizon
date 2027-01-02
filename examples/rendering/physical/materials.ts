/** What the things in the yard are made of: finished materials, and how age and weather lie on
 * them. */
import {
  color,
  defineMaterial,
  field,
  layer,
  mask,
  point,
  surface,
  type Point,
  type Surface,
} from '@everlight/rendering/material'
import { concrete } from '../../../libraries/materials/concrete'
import { gravel } from '../../../libraries/materials/gravel'
import { metal } from '../../../libraries/materials/metal'
import { moss } from '../../../libraries/materials/moss'
import { paint } from '../../../libraries/materials/paint'
import { rock } from '../../../libraries/materials/rock'
import { sand } from '../../../libraries/materials/sand'

const wet = (dry: Surface): Surface => surface.wet(dry, mask.slot('environment.wetness'))
/** Moss on what faces up, in patches that several stones share. */
const mossOn = (at: Point, share: number) =>
  layer(
    moss({ at }),
    mask.multiply(
      field.smooth(surface.facing(surface.below()), 0.4, 0.8),
      mask.noise({ size: 2.6, octaves: 5, gain: 0.6, share, softness: 0.35, seed: 31 }),
    ),
    { rise: 0.004, follow: 0.35 },
  )

const at = point.object()
const stone = wet(surface.layers(rock({ at }), mossOn(at, 0.42)))

const world = point.world()
/** Bare rock in beds, for hills that are seen from a hundred metres on. */
const cliff = (() => {
  const bend = field.multiply(field.fbm({ at: world, size: 60, octaves: 3, seed: 91 }), 9)
  const beds = field.ridged({
    ...{ at: point.stretch(point.warp(world, [bend, bend, bend]), [0.12, 1, 0.12]) },
    ...{ size: 14, octaves: 7, gain: 0.55, seed: 92 },
  })
  return surface.of({
    color: color.ramp(beds, [
      [0.2, color.hex('#4a453f')],
      [0.6, color.hex('#7d766b')],
      [0.9, color.hex('#a09788')],
    ]),
    ...{ roughness: 0.88, relief: beds, depth: 5, occlusion: field.remap(beds, [0.1, 0.6], [0.4, 1]) },
  })
})()
/** Sand between the pebbles, moss where nobody walks, and rock where nothing holds. */
const ground = wet(
  surface.layers(
    gravel({ size: 0.065 }),
    layer(sand(), mask.noise({ size: 3.1, octaves: 5, share: 0.34, softness: 0.5, seed: 61 }), {
      ...{ follow: 0.25, softness: 0.35 },
    }),
    layer(
      moss({ at: world }),
      mask.multiply(
        mask.noise({ size: 4.5, octaves: 6, gain: 0.6, share: 0.4, softness: 0.4, seed: 71 }),
        field.smooth(field.facing(), 0.55, 0.85),
      ),
      { rise: 0.006, follow: 0.4 },
    ),
    layer(
      cliff,
      field.smooth(
        field.add(
          field.facing(),
          field.multiply(field.fbm({ at: world, size: 45, octaves: 6, gain: 0.6, seed: 93 }), 0.12),
        ),
        0.93,
        0.8,
      ),
      { follow: 0 },
    ),
  ),
)
/** Concrete with dirt that has run down from its edges, and moss on old level faces. */
const cast = concrete({ at })
const runs = field.fbm({ at: point.stretch(at, [1, 0.1, 1]), size: 0.12, octaves: 5, seed: 81 })
const aged = surface.with(cast, {
  color: color.scale(
    surface.color(cast),
    field.subtract(1, field.multiply(field.smooth(runs, 0.02, 0.55), 0.42)),
  ),
})

export const materials = [
  defineMaterial('ground', ground),
  defineMaterial('stone', stone),
  defineMaterial('concrete', wet(surface.layers(aged, mossOn(at, 0.2)))),
  defineMaterial('steel', wet(metal({ wear: 0.22 }))),
  defineMaterial('rusty', wet(metal({ wear: 0.72 }))),
  defineMaterial('paint', wet(paint())),
]
