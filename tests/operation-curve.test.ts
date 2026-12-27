import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  curve,
  collection,
  compile,
  execute,
  fields,
  inputs,
  list,
  math,
  type Operation,
} from '../packages/engine/src/operation/index.js'

import { value, problem } from './support/operation.js'

const run = <T>(declaration: Operation<T>) => value(execute(value(compile(declaration)), {}))
const origin = [0, 0, 0],
  x = [1, 0, 0],
  y = [0, 1, 0],
  xy = [1, 1, 0]
const q = [0, 0, 0, 1, 1, 1]
const near = (a: number, b: number, epsilon = 1e-8) =>
  assert.ok(Math.abs(a - b) < epsilon, a + ' vs ' + b)
const close = (a: readonly number[], b: readonly number[]) => {
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) near(a[i], b[i])
}

test('a typed control point travels through the operation document and a reusable collection', () => {
  const schema = { height: z.number() }
  const { height } = inputs(schema)
  const segment = curve.cubicBezier(origin, [0, height, 0], [1, height, 0], x)
  const samples = collection.map(collection.range(0, 3), (i) =>
    curve.evaluate(segment, math.divide(i, 2)),
  )
  const initial = value(compile(samples, { inputs: schema }))
  const saved = JSON.parse(JSON.stringify(initial.document))
  const plan = value(compile(saved, { inputs: schema }))
  for (const h of [2, 4, 0]) {
    const expected = [origin, [0.5, 0.75 * h, 0], x]
    assert.deepEqual(value(execute(plan, { inputs: { height: h } })), expected)
    assert.deepEqual(run(curve.sample(curve.bezier([origin, [0, h, 0], [1, h, 0], x]), 2)), expected)
  }
})

test('rational quadratic circle agrees with an arc on shape, normal, curvature and true arc distance', () => {
  const quarter = curve.nurbs([x, xy, y], [1, Math.SQRT1_2, 1], 2, [0, 0, 0, 4, 4, 4])
  const arc = curve.arc(origin, 1, 0, Math.PI / 2)
  const result = run(
    fields({
      samples: curve.resample(quarter, 8),
      arc: curve.sample(arc, 8),
      curvature: curve.curvature(quarter, 0.35),
      normal: curve.normal(quarter, 1),
      length: curve.length(quarter),
      start: curve.tangent(quarter, 0),
      offset: curve.length(curve.offset(arc, 0.3)),
    }),
  )
  near(result.curvature, 1)
  near(result.length, Math.PI / 2)
  near(result.offset, (0.7 * Math.PI) / 2)
  close(result.start, y)
  close(result.normal, [0, -1, 0])
  result.arc.forEach((p, i) => close(p, result.samples[i]))
  const recovered = JSON.parse(JSON.stringify(run(quarter))) as curve.Curve3
  close(run(curve.evaluate(recovered, 0.5)), [Math.SQRT1_2, Math.SQRT1_2, 0])
})

test('uniform t differs from equal-distance sampling, and a repeated internal knot selects the right tangent', () => {
  const uneven = curve.quadraticBezier(origin, origin, x)
  near(run(curve.sample(uneven, 2))[1][0], 0.25)
  near(run(curve.resample(uneven, 2))[1][0], 0.5)
  const corner = curve.bSpline(
    [origin, [0.5, 0, 0], x, [1, 0.5, 0], xy],
    2,
    [0, 0, 0, 0.5, 0.5, 1, 1, 1],
  )
  close(run(curve.tangent(corner, 0.5)), y)
  near(run(curve.length(corner)), 2)
  const cat = curve.catmullRom([origin, x, xy, y])
  assert.deepEqual(run(curve.sample(cat, 3)), [origin, x, xy, y])
})

test('split and rejoin operate on data and fillets meet incoming and outgoing edges tangentially', () => {
  const bend = curve.fillet(origin, x, xy, 0.25)
  const ends = run(curve.sample(bend, 1))
  close(ends[0], [0.75, 0, 0])
  close(ends[1], [1, 0.25, 0])
  close(run(curve.tangent(bend, 0)), x)
  close(run(curve.tangent(bend, 1)), y)
  const path = curve.join(list(curve.line(origin, ends[0]), bend, curve.line(ends[1], xy)))
  const halves = curve.split(path, 0.25)
  const reversed = curve.reverse(curve.join(halves))
  near(run(curve.length(reversed)), 1.5 + Math.PI / 8)
  close(run(curve.evaluate(reversed, 0)), xy)
  close(run(curve.evaluate(curve.trim(path, 1 / 3, 2 / 3), 1)), ends[1])
})

test('invalid modelling inputs fail before a malformed curve or nonfinite sample escapes', () => {
  for (const invalid of [
    curve.line([0, 0], x),
    curve.nurbs([origin, x, xy], [1, 0, 1], 2, q),
    curve.bSpline([x, y], 1, [0, 1, 1, 1]),
    curve.join([curve.line(origin, x), curve.line(y, xy)]),
    curve.sample(curve.line(x, y), 0),
    curve.normal(curve.line(origin, x), 0.5),
    curve.fillet(origin, x, xy, 2),
    curve.arc(origin, -1, 0, 1),
    curve.trim(curve.line(origin, x), 0, 1.1),
    curve.split(curve.line(origin, x), 0),
  ] as Operation<unknown>[]) {
    problem(execute(value(compile(invalid)), {}))
  }
})
