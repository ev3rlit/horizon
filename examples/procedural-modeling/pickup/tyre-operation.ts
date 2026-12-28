// One wheel recipe serves both the editor and the pickup app.
// Distances remain in millimetres until Press converts them to metres.
import { z } from 'zod'
import { rows } from '../../../packages/engine/src/composition'
import {
  collection,
  compare,
  compile,
  execute,
  fields,
  geometry,
  inputs,
  list,
  logic,
  lookup,
  math,
  transform,
  vector,
  type Operand,
  type Operation,
} from '../../../packages/engine/src/operation'
import { origin, type Press, type V } from './forming'
import { controls, read, type Layout } from './parameters'

type N = Operand<number>
const { add, subtract: sub, multiply: mul, remainder } = math

// Keep the bound names in sync with the assembly dependency list.
export const tyreDrivers = ['radius', 'tread', 'rimRadius'] as const
type Dimensions = Pick<Layout, (typeof tyreDrivers)[number]>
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
const radius = lookup(dimensions, 'radius')
const halfWidth = math.divide(lookup(dimensions, 'tread'), 2)
const rimRadius = lookup(dimensions, 'rimRadius')
const stationCount = 56
const pitch = (2 * Math.PI) / stationCount
const blockLength = mul(mul(2, radius), math.tan(pitch * 0.4))

// The contact patch is the outermost corner of the tilted shoulder block.
// Yaw leaves Y unchanged. Both mirrored shoulders have the same radial reach.
const shoulderSize = vector.vec3(mul(halfWidth, 0.4), 20, sub(blockLength, 4))
const shoulderRoll = 0.095
const shoulder = geometry.transform(geometry.box(shoulderSize), transform.rotateZ(shoulderRoll))
const reach = vector.y(lookup(geometry.bounds(shoulder), 'max'))
const shoulderRadius = sub(radius, reach)

function halfProfile(side: -1 | 1) {
  const w = mul(side, halfWidth)
  return [
    vector.vec2(rimRadius, mul(w, 0.77)),
    vector.vec2(add(rimRadius, 14), mul(w, 0.9)),
    vector.vec2(add(rimRadius, 35), mul(w, 0.966)),
    vector.vec2(sub(radius, 64), w),
    vector.vec2(sub(radius, 34), mul(w, 0.965)),
    vector.vec2(sub(radius, 18), mul(w, 0.9)),
    vector.vec2(sub(radius, 10), mul(w, 0.77)),
  ]
}
const carcass = list(...halfProfile(-1), ...halfProfile(1).reverse())
function rib(ribRadius: N, scale: number) {
  const x = mul(halfWidth, scale)
  return list(
    vector.vec2(sub(ribRadius, 3), sub(x, 5)),
    vector.vec2(add(ribRadius, 3), sub(x, 5)),
    vector.vec2(add(ribRadius, 3), add(x, 1)),
    vector.vec2(sub(ribRadius, 1), add(x, 2.5)),
  )
}
const ribs = list(
  rib(add(rimRadius, 21), 0.92),
  rib(add(rimRadius, 32), 0.96),
  rib(sub(radius, 58), 1),
  rib(sub(radius, 47), 0.99),
)

// Blocks share local dimensions. The rotation tilts the block, then turns the
// whole tread station about the axle. It does not change the rim or axle datum.
function block(angle: N, x: N, radius: N, size: Operation<V>, yaw: N = 0, roll = 0, tilt = 0) {
  return fields({
    at: vector.cylindrical(radius, angle, x),
    size,
    turn: vector.vec3(tilt ? add(angle, tilt) : angle, yaw, roll),
  })
}

const innerSize = vector.vec3(mul(halfWidth, 0.257), 14, blockLength)
const centreSize = vector.vec3(mul(halfWidth, 0.289), 14, blockLength)
const markSize = vector.vec3(5, 31, 5)
const beltRadius = sub(radius, 8)

// Keep seven blocks in station order so face addresses survive slider edits.
const stations = collection.flatMap(collection.range(0, stationCount), (i) => {
  const angle = mul(i, pitch)
  const sign = logic.choose(compare.equals(remainder(i, 2), 0), 1, -1)
  const outer = rows.read<number>('shoulderRadius')
  const side = (s: -1 | 1) => {
    const wallSize = vector.vec3(mul(halfWidth, 0.166), 15, add(sub(blockLength, 8), mul(sign, s)))
    return [
      block(angle, mul(halfWidth, s * 0.66), outer, shoulderSize, -s * 0.11, -s * shoulderRoll),
      block(add(angle, pitch * 0.21), mul(halfWidth, s * 0.309), beltRadius, innerSize, s * 0.23),
      block(angle, mul(halfWidth, s * 0.894), sub(radius, 25.5), wallSize, s * 0.12, -s * 0.64),
    ]
  }
  const centre = block(add(angle, pitch * 0.51), 0, beltRadius, centreSize, mul(sign, -0.19))
  return list(...side(-1), ...side(1), centre)
})
// Evaluate the bounding box once per edited tyre, outside the 56-station loop.
const blocks: typeof stations = rows.letIn('shoulderRadius', shoulderRadius, stations)
const marks = collection.map(collection.range(0, 60), (i) =>
  block(math.divide(mul(Math.PI, i), 30), mul(halfWidth, 0.988), sub(radius, 50), markSize, 0, 0, 0.31),
)

/** Compile the 14-point profile, sidewall ribs, contact blocks and markings once. */
export const tyrePlan = read(compile(fields({ carcass, ribs, blocks, marks }), { inputs: tyreInputs }))

/** Evaluate the wheel-local description independently of the render device. */
export function describeTyre({ radius, tread, rimRadius }: Dimensions) {
  return read(execute(tyrePlan, { inputs: { dimensions: { radius, tread, rimRadius } } }))
}

/** Feed the common pressing pipeline once. The axle sites share its baked layers. */
export function formTyre(g: Press, d: Dimensions) {
  const shape = describeTyre(d)
  g.spin('rubber', origin, shape.carcass, 96)
  for (const ring of shape.ribs) g.spin('tread', origin, ring, 80)
  for (const p of shape.blocks) g.pad('tread', p.at, p.size, 0, 0, p.turn)
  for (const p of shape.marks) g.pad('rubber', p.at, p.size, 0, 0, p.turn)
}
