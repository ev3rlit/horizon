import assert from 'node:assert/strict'
import test from 'node:test'
import { readElevation } from '../packages/engine/src/elevation'
import {
  compileField,
  compileFieldResult,
  elevationPatch,
  point,
  sample,
  space,
} from '../packages/engine/src/field'
import { measureResult, quantity, type Measure } from '../packages/engine/src/units'
import type { Result } from '../packages/engine/src/composition'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string, path: (string | number)[]) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code)
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
}

const area = { column: 1, row: 1, columns: 3, rows: 2 }
const ridge = space('Ridge', 'm')
function survey() {
  return {
    id: 'Ridge' as const,
    side: 5,
    heights: Float32Array.of(
      -100,
      -50,
      -40,
      -30,
      -100,
      -20,
      0,
      1,
      4,
      20,
      -10,
      2,
      3,
      7,
      15,
      -1,
      4,
      8,
      16,
      32,
      100,
      80,
      70,
      60,
      50,
    ),
    get channels(): Float32Array {
      return assert.fail('patch creation must not compute drainage')
    },
  }
}
test('A terrain patch retains one ring of neighbours for interpolation and exposes only its requested points', () => {
  const source = survey()
  const patch = value(elevationPatch(source, area))
  assert.equal(patch.padding, 1)
  assert.equal(patch.unit, 'm')
  assert.equal(patch.values.length, 20)
  assert.deepEqual(patch.window, area)
  assert.deepEqual(patch.lattice.x, { min: -16000, max: 16000, count: 5 })
  assert.deepEqual(compileField(patch).lattice, {
    space: ridge,
    x: { min: -8000, max: 8000, count: 3 },
    z: { min: -8000, max: 0, count: 2 },
  })
  const expr: Measure<'m'> = sample(patch, point(ridge, -4000, -2000))
  assert.deepEqual(value(measureResult(expr)), quantity('m', readElevation(source, -4000, -2000)))
  const plan = compileField(JSON.parse(JSON.stringify(patch)))
  assert.deepEqual(plan.bounds, { unit: 'm', min: 0, max: 7 })
  for (let j = 0; j <= 32; j++)
    for (let i = 0; i <= 64; i++) {
      const x = i * 250 - 8000,
        z = j * 250 - 8000
      assert.equal(value(plan.read(point(ridge, x, z))).value, readElevation(source, x, z))
    }
  problem(plan.read(point(ridge, 8001, 0)), 'field.outside', ['x'])
  problem(plan.read(point(ridge, 0, 1)), 'field.outside', ['z'])
  const expected = readElevation(source, 500, -400)
  source.heights.fill(0)
  assert.equal(value(measureResult(sample(patch, point(ridge, 500, -400)))).value, expected)
  const clamped = compileField({ ...patch, edge: 'clamp' })
  assert.equal(value(clamped.read(point(ridge, -12345, 1))).value, 2)
  if (false) {
    // @ts-expect-error Elevation patches retain the survey frame.
    sample(patch, point(space('Ocean', 'm'), 2, 3))
  }
})
test('Border patches reproduce the global clamp at all four corners and a query on each side of a seam', () => {
  const original = survey()
  for (const row of [0, 2])
    for (const column of [0, 2]) {
      const field = value(elevationPatch(original, { row, column, rows: 3, columns: 3 }))
      const plan = compileField(field)
      const xs = Float64Array.from(
        { length: 1025 },
        (_, i) => column * 8000 - 16000 + (16000 * i) / 1024,
      )
      const zs = Float64Array.from(
        { length: 1025 },
        (_, i) => row * 8000 - 16000 + (16000 * ((i * 31) % 1025)) / 1024,
      )
      const series = value(plan.readMany(ridge, xs, zs))
      for (let i = 0; i < xs.length; i++)
        assert.equal(series.values[i], readElevation(original, xs[i], zs[i]))
    }
})
test('Malformed surveys, excessive patches and invalid padding report their input path before exposing data', () => {
  const source = survey()
  problem(elevationPatch(source, { ...area, columns: 6 }), 'field.window', ['columns'])
  problem(elevationPatch(source, { ...area, row: 5 }), 'field.window', ['row'])
  problem(elevationPatch(source, { ...area, row: -1 }), 'schema.invalid', ['row'])
  problem(elevationPatch({ id: 'Ridge', side: 5, heights: new Float32Array(8) }, area), 'field.shape', [
    'heights',
  ])
  const large = { id: 'Wide', side: 257, heights: new Float32Array(257 * 257) }
  problem(elevationPatch(large, { row: 0, column: 0, rows: 255, columns: 255 }), 'field.capacity', [
    'values',
  ])
  const valid = value(elevationPatch(source, area))
  problem(compileFieldResult({ ...valid, padding: 0 }), 'field.shape', ['values'])
  const corrupt = survey()
  corrupt.heights[0] = Infinity
  problem(elevationPatch(corrupt, area), 'math.nonFinite', ['heights', 0])
  let reads = 0
  const accessor = {
    id: 'Source',
    side: 5,
    get heights() {
      reads++
      return new Float32Array(25)
    },
  }
  problem(elevationPatch(accessor, area), 'declaration.value', ['heights'])
  assert.equal(reads, 0)
})

test('Opening the same window in all three filters changes array addresses, never its source coordinates', () => {
  const original = survey()
  const full = value(elevationPatch(original, { row: 0, column: 0, rows: 5, columns: 5 }))
  for (const filter of ['nearest', 'linear', 'monotone'] as const) {
    const all = compileField({ ...full, filter })
    for (const column of [0, 1, 2]) {
      const sub = value(elevationPatch(original, { column, row: 0, columns: 3, rows: 5 }))
      const view = compileField({ ...sub, filter })
      const xs = Float64Array.from(
        { length: 1000 },
        (_, i) => -16000 + column * 8000 + ((i * 123.456789) % 16000),
      )
      const zs = Float64Array.from(xs, (_, i) => -16000 + ((i * 987.654321) % 32000))
      assert.deepEqual(value(all.readMany(ridge, xs, zs)), value(view.readMany(ridge, xs, zs)))
    }
  }
})
test('A logical window guards its own boundaries even when the source and its padding extend farther', () => {
  const field = value(elevationPatch(survey(), area))
  problem(compileFieldResult({ ...field, window: { ...area, rows: 10 } }), 'field.window', [
    'window',
    'rows',
  ])
  problem(compileFieldResult({ ...field, window: { ...area, column: -1 } }), 'schema.invalid', [
    'window',
    'column',
  ])
  problem(compileFieldResult({ ...field, window: { ...area, row: 5 } }), 'field.window', [
    'window',
    'row',
  ])
  const plan = compileField({ ...field, unit: 'degC', filter: 'linear' })
  assert.deepEqual(plan.bounds, { unit: 'degC', min: 0, max: 7 })
  assert.equal(value(plan.read(point(ridge, 4000, -4000))).value, 3.75)
  problem(
    compileFieldResult({ ...field, unit: 'degC', values: [-500, ...field.values.slice(1)] }),
    'unit.absoluteZero',
    ['values', 0],
  )
})
test('A range with coincident interior coordinates is not a lattice', () => {
  const field = value(elevationPatch(survey(), area))
  const x = { min: 1e16, max: 1e16 + 8, count: 6 }
  problem(compileFieldResult({ ...field, lattice: { ...field.lattice, x } }), 'field.resolution', [
    'lattice',
    'x',
    'count',
  ])
})
