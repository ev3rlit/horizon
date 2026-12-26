import {
  color,
  field,
  layer,
  point,
  surface,
  type Point,
  type Surface,
} from '@everlight/rendering/material'
import { metal } from './metal'

/** Lacquer in the base colour of the surface over steel. It chips at random and most on edges, the
 * metal below has begun to rust, and rust runs down from the chips. `wear` is the share that is gone. */
export function paint(options: Readonly<{ wear?: number; at?: Point; seed?: number }> = {}): Surface {
  const { wear = 0.12, at = point.object(), seed = 700 } = options
  const attack = field.fbm({ at, size: 0.16, octaves: 7, gain: 0.6, seed })
  // Tight curves are edges and beads, where things rub and knock.
  const edges = field.smooth(field.curvature(), 12, 90)
  const reach = field.add(attack, (wear - 0.5) * 0.9, field.multiply(edges, 0.3))
  const runs = field.fbm({
    ...{ at: point.stretch(at, [1, 0.08, 1]), size: 0.05, octaves: 4, seed: seed + 1 },
  })
  const streak = field.multiply(field.smooth(runs, 0.05, 0.6), field.smooth(attack, -0.25, 0.2), 0.6)
  const bleached = field.fbm({ at, size: 0.5, octaves: 4, seed: seed + 2 })
  const dents = field.fbm({ at, size: 0.09, octaves: 2, seed: seed + 3 })
  const lacquer = surface.of({
    color: color.mix(
      color.scale(color.surface(), field.add(1, field.multiply(bleached, 0.22))),
      color.hex('#5c3a22'),
      streak,
    ),
    roughness: field.add(0.38, field.multiply(bleached, 0.12), field.multiply(streak, 0.35)),
    relief: field.remap(dents, [-1, 1]),
    depth: 0.0016,
  })
  const chips = field.invert(field.smooth(reach, -0.012, 0.012))
  return surface.layers(
    metal({ wear: 0.7, at, seed: seed + 5 }),
    layer(lacquer, chips, { follow: 0.15, softness: 0.1, rise: 0.0002 }),
  )
}
