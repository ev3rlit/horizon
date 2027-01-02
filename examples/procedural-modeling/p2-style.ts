import { declareField, fields } from '../../packages/rendering/src/features'
import {
  color,
  defineMaterial,
  field,
  layer,
  point,
  surface,
  type Field,
} from '@everlight/rendering/material'
import { feature, module, wgsl } from '../../packages/rendering/src/index'
import { metal } from '../../libraries/materials/metal'
import { paint } from '../../libraries/materials/paint'

export const wearField = fields.remap(fields.altitude(), [0, 4])
const scratch = { u: 0.2, v: 0.25, du: 0.02, dv: 0.06 }
export function scratchAt(u: number, v: number) {
  return Math.max(
    0,
    1 - Math.max(Math.abs(u - scratch.u) / scratch.du, Math.abs(v - scratch.v) / scratch.dv),
  )
}

// The material and the exact, pre-lighting probe call this same function. The former gets
// its UV from the fragment stage, the latter from the triangle's three actual corner UVs.
const scratchModule = feature(
  'sample.scratch',
  {
    category: 'material',
    description: 'A local chip anchored to the face chart.',
  },
  module('sample.scratch', {
    description: 'Returns the strength of the chip at a point on the surface.',
    code: wgsl`
    fn local_scratch(uv: vec2f) -> f32 {
      let d = abs(uv - vec2f(${scratch.u}, ${scratch.v})) / vec2f(${scratch.du}, ${scratch.dv});
      return max(0.0, 1.0 - max(d.x, d.y));
    }
  `,
  }),
)
const uv = point.uv()
const chip: Field = {
  kind: 'materialNode',
  gives: 'field',
  args: [uv],
  uses: ['sample.scratch', 'field.values'],
  code: 'field_constant(local_scratch(($0).place.xy))',
}

// The footprint of the low-budget alternative is a circle of radius 10 cm on the floor.
// Restrict it to the outward normal of the +Y face at either assembly pose.
const x = field.multiply(field.subtract(field.coordinate('x', uv), field.extra(1)), 10)
const z = field.multiply(field.subtract(field.coordinate('y', uv), field.extra(2)), 6)
const disc = field.multiply(
  field.extra(3),
  field.smooth(field.facing(), 0.62, 0.79),
  field.smooth(field.add(field.multiply(x, x), field.multiply(z, z)), 0.0121, 0.0081),
)
const at = point.object({ shared: true })
const base = paint({ wear: 0.06, at, seed: 700 })
const exposed = metal({ wear: 0.15, at, seed: 705 })
const dust = surface.of({
  color: color.hex('#c5b59b'),
  roughness: 0.91,
  relief: field.remap(field.fbm({ at, size: 0.12, octaves: 3, seed: 715 }), [-1, 1]),
  depth: 0.0004,
})
const reveal = field.maximum(
  field.slot('surface.wear'),
  chip,
  field.clamp(field.multiply(-1, field.extra(5))),
)
const coat = surface.layers(
  base,
  layer(exposed, reveal, { follow: 1, softness: 1 }),
  layer(
    surface.of({ color: color.hex('#96928a'), metallic: 1, roughness: 0.3, relief: disc, depth: 0.012 }),
    disc,
    { rise: 0.001 },
  ),
)
const style = surface.settle(coat, dust, field.add(0.07, field.multiply(0.11, field.extra(0))), {
  rise: 0.0005,
})
export const p2Style = [
  declareField('surface.wear', wearField, {
    space: 'world',
    slot: true,
    unit: 'normalized',
    range: [0, 1],
  }),
  scratchModule,
  defineMaterial('workshop', style),
  defineMaterial('worklight', surface.of({ color: [0.32, 0.65, 0.9], emissive: [5400, 12200, 18600] })),
] as const
