import assert from 'node:assert/strict'
import test from 'node:test'
import {
  axis,
  compileField,
  lattice,
  point,
  scalarField,
  space,
  type FieldPlan,
  type Readings,
} from '../packages/engine/src/field'
import { type Result } from '../packages/engine/src/composition'

const ridge = space('Ridge', 'm')
const sites = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const air = scalarField(sites, 'degC', [-10, -5, 0, -2, 3, 8])
const weather = compileField(air)
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string, path: (string | number)[]) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code)
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  assert.equal('value' in r, false)
  return r.error
}

test('Field batches retain the output unit, never borrow or mutate the caller’s storage, and support empty runs', () => {
  const x = Float64Array.of(-10, 5, 10),
    z = Float32Array.of(0, 2, 4)
  const series: Readings<'degC'> = value(weather.readMany(ridge, x, z))
  assert.equal(series.unit, 'degC')
  assert.ok(series.values instanceof Float64Array)
  assert.deepEqual([...series.values], [-10, 1.5, 8])
  x[1] = 0
  assert.equal(series.values[1], 1.5)
  series.values[0] = 300
  assert.deepEqual([...value(weather.readMany(ridge, x, z)).values], [-10, -1, 8])
  assert.deepEqual([...x], [-10, 0, 10])
  assert.deepEqual([...z], [0, 2, 4])
  assert.equal(value(weather.readMany(ridge, x.subarray(0, 0), z.subarray(3))).values.length, 0)
  if (false) {
    // @ts-expect-error A batch also needs the correct named space.
    weather.readMany(space('Bay', 'm'), x, z)
    // @ts-expect-error A batch of temperatures is not a batch of heights.
    const heights: Readings<'m'> = series
    void heights
  }
})
test('A bad coordinate rejects the whole operation and leaves a reusable plan. The error carries axis and index', () => {
  const plan: FieldPlan = weather
  const x = Float64Array.of(-5, 0, 3),
    z = Float64Array.of(0, 4, 0)
  problem(plan.readMany(space('Lake', 'm'), x, z), 'field.space', ['space', 'id'])
  problem(plan.readMany(space('', 'm'), x, z), 'schema.invalid', ['space', 'id'])
  problem(plan.readMany(space('Ridge', 'cm'), x, z), 'unit.mismatch', ['space', 'unit'])
  problem(plan.readMany(ridge, x, z.subarray(1)), 'field.length', ['z'])
  problem(plan.readMany(ridge, [] as unknown as Float32Array, z), 'field.buffer', ['x'])
  z[2] = 5
  const issue = problem(plan.readMany(ridge, x, z), 'field.outside', ['z', 2])
  assert.equal(issue.kind, 'rejection')
  assert.equal(issue.phase, 'runtime')
  assert.deepEqual([...z], [0, 4, 5])
  x[1] = Infinity
  problem(plan.readMany(ridge, x, z), 'math.nonFinite', ['x', 1])
  x[1] = 0
  z[2] = NaN
  problem(plan.readMany(ridge, x, z), 'math.nonFinite', ['z', 2])
  z[2] = 4
  assert.equal(value(plan.readMany(ridge, x, z)).values[2], value(plan.read(point(ridge, 3, 4))).value)
  const sent = new Float32Array(3)
  structuredClone(sent, { transfer: [sent.buffer] })
  problem(plan.readMany(ridge, sent, z), 'field.buffer', ['x'])
  if (typeof SharedArrayBuffer !== 'undefined') {
    problem(plan.readMany(ridge, x, new Float64Array(new SharedArrayBuffer(24))), 'field.buffer', ['z'])
  }
})
test('Batched bilinear samples match independent integer corner weights on rectangular grids', () => {
  let seed = 431
  const random = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n
  for (let run = 0; run < 64; run++) {
    const w = 2 + random(17),
      h = 2 + random(11)
    const startX = random(40) - 15,
      startZ = random(80) - 50
    const dx = 1 + random(11),
      dz = 1 + random(17)
    const grid = lattice(
      ridge,
      axis(startX, startX + dx * (w - 1), w),
      axis(startZ, startZ + dz * (h - 1), h),
    )
    const values = Array.from({ length: w * h }, () => random(200001) - 100000)
    const plan = compileField(scalarField(grid, 'm', values))
    const x = new Float64Array(1024),
      z = new Float64Array(x.length),
      expected = new Float64Array(x.length)
    for (let n = 0; n < x.length; n++) {
      const i = random(w - 1),
        j = random(h - 1),
        u = random(65),
        v = random(65),
        k = j * w + i
      x[n] = startX + (i + u / 64) * dx
      z[n] = startZ + (j + v / 64) * dz
      expected[n] =
        (values[k] * (64 - u) * (64 - v) +
          values[k + 1] * u * (64 - v) +
          values[k + w] * (64 - u) * v +
          values[k + w + 1] * u * v) /
        4096
    }
    const actual = value(plan.readMany(ridge, x, z))
    for (let n = 0; n < x.length; n++) assert.ok(Math.abs(actual.values[n] - expected[n]) <= 1e-8)
  }
})

test('Reading coordinates does not evaluate a supplied length or storage accessor', () => {
  let touched = 0
  const x = new Float64Array([0, 5])
  Object.defineProperties(x, {
    length: {
      get() {
        touched++
        return 200
      },
    },
    buffer: {
      get() {
        touched++
        return new ArrayBuffer(0)
      },
    },
  })
  const values = value(weather.readMany(ridge, x, Float64Array.of(2, 2)))
  assert.deepEqual([...values.values], [-1, 1.5])
  assert.equal(touched, 0)
})
