// The same rubber and tread as running-gear.ts, authored as one portable plan.
// Distances remain in millimetres until Press converts them to metres.
import { z } from 'zod'
import {
  collection,
  compare,
  compile,
  execute,
  fields,
  inputs,
  list,
  logic,
  lookup,
  vector,
  math,
  type Operand,
} from '../../../packages/engine/src/operation'
import { axleSites, section } from './assembly'
import { origin, type Press } from './forming'
import { controls, read, type Layout } from './parameters'

type N = Operand<number>
const { add, subtract: sub, multiply: mul, remainder } = math

// Keep the bound names in sync with the assembly dependency list.
const drivers = ['radius', 'tread', 'rimRadius'] as const
type Dimensions = Pick<Layout, (typeof drivers)[number]>
const { tire, tread, rim } = controls
export const tyreInputs = {
  dimensions: z
    .strictObject({
      radius: z
        .number()
        .min(tire.min / 2)
        .max(tire.max / 2),
      tread: z.number().min(tread.min).max(tread.max),
      rimRadius: z
        .number()
        .min(rim.min * 12.7)
        .max(rim.max * 12.7),
    })
    .refine((d) => d.radius - d.rimRadius >= 110, 'Minimum sidewall is 110 mm'),
}
const { dimensions } = inputs(tyreInputs)
const r = lookup(dimensions, 'radius')
const h = math.divide(lookup(dimensions, 'tread'), 2)
const b = lookup(dimensions, 'rimRadius')
const cuts = 56
const step = (2 * Math.PI) / cuts
const length = mul(mul(2, r), math.tan(step * 0.4))
const outer = sub(sub(r, mul(10, math.cos(0.095))), mul(mul(0.2, h), math.sin(0.095)))

function halfProfile(s: number) {
  const w = mul(s, h)
  return [
    list(b, mul(w, 0.77)),
    list(add(b, 14), mul(w, 0.9)),
    list(add(b, 35), mul(w, 0.966)),
    list(sub(r, 64), w),
    list(sub(r, 34), mul(w, 0.965)),
    list(sub(r, 18), mul(w, 0.9)),
    list(sub(r, 10), mul(w, 0.77)),
  ]
}
const carcass = list(...halfProfile(-1), ...halfProfile(1).reverse())
function rib(radius: N, scale: number) {
  const x = mul(h, scale)
  return list(
    list(sub(radius, 3), sub(x, 5)),
    list(add(radius, 3), sub(x, 5)),
    list(add(radius, 3), add(x, 1)),
    list(sub(radius, 1), add(x, 2.5)),
  )
}
const ribs = list(
  rib(add(b, 21), 0.92),
  rib(add(b, 32), 0.96),
  rib(sub(r, 58), 1),
  rib(sub(r, 47), 0.99),
)

// An operation builder returns a record. It never allocates a mesh.
function block(a: N, x: N, radius: N, width: N, depth: N, span: N, yaw: N, roll: N, tilt = 0) {
  return fields({
    at: vector.cylindrical(radius, a, x),
    size: list(width, depth, span),
    turn: list(tilt === 0 ? a : add(a, tilt), yaw, roll),
  })
}

// Seven blocks per station. Preserve winding and order for stable face keys.
const blocks = collection.flatMap(collection.range(0, cuts), (i) => {
  const a = mul(i, step)
  const sign = logic.choose(compare.equals(remainder(i, 2), 0), 1, -1)
  const side = (s: -1 | 1) => [
    block(a, mul(s, mul(0.66, h)), outer, mul(h, 0.4), 20, sub(length, 4), -s * 0.11, -s * 0.095),
    block(add(a, step * 0.21), mul(mul(s, h), 0.309), sub(r, 8), mul(h, 0.257), 14, length, s * 0.23, 0),
    block(
      a,
      mul(mul(s, h), 0.894),
      sub(r, 25.5),
      mul(h, 0.166),
      15,
      add(sub(length, 8), mul(sign, s)),
      s * 0.12,
      -s * 0.64,
    ),
  ]
  const centre = block(add(a, step * 0.51), 0, sub(r, 8), mul(h, 0.289), 14, length, mul(sign, -0.19), 0)
  return list(...side(-1), ...side(1), centre)
})

const marks = collection.map(collection.range(0, 60), (i) =>
  block(math.divide(mul(Math.PI, i), 30), mul(h, 0.988), sub(r, 50), 5, 31, 5, 0, 0, 0.31),
)

/** Compile the 14-point profile, sidewall ribs, contact blocks and markings once. */
export const tyrePlan = read(compile(fields({ carcass, ribs, blocks, marks }), { inputs: tyreInputs }))

/** Evaluate the description without allocating any render meshes. */
export function describeTyre({ radius, tread, rimRadius }: Dimensions) {
  return read(execute(tyrePlan, { inputs: { dimensions: { radius, tread, rimRadius } } }))
}

function formTyre(g: Press, d: Dimensions) {
  const shape = describeTyre(d)
  g.spin('rubber', origin, shape.carcass, 96)
  for (const ring of shape.ribs) g.spin('tread', origin, ring, 80)
  for (const p of shape.blocks) g.pad('tread', p.at, p.size, 0, 0, p.turn)
  for (const p of shape.marks) g.pad('rubber', p.at, p.size, 0, 0, p.turn)
}

/** Alternative rubber-only section. The production wheel also casts the metal rim. */
export const tyreSection = section('wheel', '타이어', drivers, axleSites, formTyre)
