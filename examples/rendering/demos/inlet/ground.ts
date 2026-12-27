import {
  defineMaterial,
  field,
  color,
  point,
  surface,
  mask,
  layer,
  shading,
} from '@everlight/rendering/material'
import { slope, tidalLimit } from './ridge'
import { terrainMaterial } from '@everlight/rendering/features'

export function ground(lush: boolean) {
  const at = point.world()
  const n = (size: number, octaves: number, seed: number) =>
    field.fbm({ at, size, octaves, seed, gain: 0.54 })
  const { add, multiply: mul, smooth, remap } = field
  const patches = n(126, 6, 72)
  const sandgrain = n(0.22, 6, 30)
  const tufts = n(1.3, 6, 38)
  const tarnish = n(11, 5, 24)
  const strata = field.ridged({
    at: point.stretch(point.warp(at, [0, mul(n(88, 4, 55), 14), 0]), [0.32, 1.5, 0.45]),
    size: 20,
    octaves: 8,
    seed: 45,
  })
  const fractures = field.ridged({ at, size: 42, octaves: 8, seed: 37 })
  const ledges = add(mul(strata, 0.49), mul(fractures, 0.51), mul(tarnish, 0.038), mul(sandgrain, 0.065))
  const rock = surface.of({
    color: color.scale(
      color.ramp(ledges, [
        [0.28, color.hex('#24232b')],
        [0.56, color.hex('#4f4945')],
        [0.8, color.hex('#8c8377')],
      ]),
      remap(patches, [-0.6, 0.6], [0.58, 1.3]),
    ),
    roughness: 0.78,
    relief: ledges,
    depth: 3.1,
    occlusion: remap(ledges, [0.25, 0.62], [0.52, 1]),
  })
  const grass = surface.of({
    color: color.scale(
      color.ramp(add(patches, mul(tarnish, 0.43)), [
        [-0.55, color.hex(lush ? '#303e23' : '#614537')],
        [-0.06, color.hex(lush ? '#50532b' : '#8d653b')],
        [0.45, color.hex(lush ? '#957d3e' : '#c79562')],
      ]),
      remap(tufts, [-0.65, 0.65], [0.53, 1.36]),
    ),
    roughness: 0.88,
    relief: add(mul(tufts, 0.48), 0.5),
    depth: 0.059,
    shading: shading.subsurface(0.18),
  })
  const altitude = field.altitude()
  const level = mul(
    slope,
    field.clamp(field.subtract(field.coordinate('z'), tidalLimit), 0, 512 - tidalLimit),
  )
  const above = field.subtract(altitude, level)
  const dry = smooth(add(above, mul(tarnish, 0.29), mul(tufts, 0.12)), 0.1, 1.08)
  const pebbles = field.cells({ at, size: 0.135, seed: 52 })
  const gravel = mul(smooth(pebbles.edge, 0, 0.18), smooth(tarnish, -0.35, 0.19), pebbles.random())
  const beach = surface.of({
    color: color.scale(
      color.mix(color.hex('#272830'), color.hex('#817468'), dry),
      add(
        remap(add(tarnish, mul(tufts, 0.32), mul(sandgrain, 0.45)), [-0.65, 0.65], [0.6, 1.27]),
        mul(gravel, 0.62),
      ),
    ),
    roughness: add(0.24, mul(dry, 0.56)),
    relief: add(0.34, mul(sandgrain, 0.24), mul(gravel, 0.68)),
    depth: 0.017,
  })
  const drift = add(0.5, mul(n(22, 7, 79), 0.47))
  const snow = surface.of({
    color: color.mix(color.hex('#afbfc9'), color.hex('#f7f5ec'), drift),
    relief: drift,
    depth: 0.36,
    roughness: 0.77,
    shading: shading.subsurface(0.34),
  })
  const blades = add(field.facing(), mul(patches, 0.13), mul(tarnish, 0.12), mul(tufts, 0.045))
  const pasture = mul(smooth(blades, 0.75, 0.91), smooth(add(altitude, mul(patches, 86)), 245, 61))
  const melt = add(
    altitude,
    mul(patches, 97),
    mul(tarnish, 38),
    mul(field.subtract(field.facing(), 0.8), 172),
  )
  return terrainMaterial(
    defineMaterial(
      'estuary',
      surface.layers(
        rock,
        layer(grass, pasture),
        layer(
          beach,
          mul(
            smooth(add(above, mul(patches, 1.27), mul(tarnish, 0.5), mul(tufts, 0.23)), 3.8, 1.34),
            mask.slope(32, 60),
          ),
        ),
        layer(
          snow,
          mul(smooth(melt, 234, 337), smooth(add(field.facing(), mul(tarnish, 0.19)), 0.47, 0.81)),
        ),
      ),
    ),
  )
}

// Multiscale fissures in the exposed erratics; a dark, smoother band where the waves reach.
const veins = field.ridged({ size: 1.58, octaves: 7, seed: 46, gain: 0.57 })
const flecks = field.fbm({ size: 0.19, octaves: 5, seed: 43 })
const stone = field.add(veins, field.multiply(flecks, 0.18))
const damp = mask.height(0.7, 0.09)
export const basalt = defineMaterial(
  'erratic',
  surface.of({
    color: color.scale(
      color.surface(),
      field.multiply(
        field.remap(stone, [0.25, 0.83], [0.43, 1.68]),
        field.subtract(1, field.multiply(damp, 0.48)),
      ),
    ),
    roughness: field.subtract(0.84, field.multiply(damp, 0.53)),
    relief: stone,
    depth: 0.08,
    occlusion: field.remap(stone, [0.22, 0.52], [0.45, 1]),
  }),
)
