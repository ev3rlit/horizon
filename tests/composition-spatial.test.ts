import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  axis,
  compileField,
  compileFieldResult,
  fieldSchema,
  lattice,
  point,
  sample,
  scalarField,
  space,
  type Field,
} from '../packages/engine/src/field'
import {
  celsius,
  convert,
  difference,
  kelvin,
  measureResult,
  quantity,
  temperatureDelta,
  type Measure,
  type Quantity,
} from '../packages/engine/src/units'
import { flatMap, pipe, type Result } from '../packages/engine/src/composition'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(r: Result<unknown>, code: string, path: (string | number)[]) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}

const ridge = space('Ridge', 'm')
const sites = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const rock = scalarField(sites, 'm', [100, 120, 140, 140, 160, 180])
const wind = scalarField(sites, 'degC', [-10, -5, 0, -2, 3, 8])
const station = point(ridge, 5, 2)

test('One sample expression reads elevation and air temperature, retaining their types through further composition', () => {
  const ground: Field<typeof ridge, 'm'> = rock
  const height: Measure<'m'> = sample(ground, station)
  const outside: Measure<'degC'> = sample(wind, station)
  const forecast: Result<Quantity<'K'>> = measureResult(convert(outside, 'K'))
  assert.deepEqual(value(measureResult(height)), quantity('m', 150))
  assert.deepEqual(value(measureResult(outside)), celsius(1.5))
  assert.deepEqual(value(forecast), kelvin(274.65))
  const change = difference(sample(wind, point(ridge, 10, 4)), outside)
  for (const data of [change, parse(stringify(change)), JSON.parse(JSON.stringify(change))]) {
    assert.deepEqual(value(measureResult(data)), temperatureDelta(6.5))
  }
  assert.deepEqual(value(measureResult(difference(quantity('m', 152), height))), quantity('m', 2))
  if (false) {
    // @ts-expect-error A position from another frame is not a point on the ridge.
    sample(wind, point(space('Cloud', 'm'), 5, 2))
    // @ts-expect-error The same frame name does not implicitly rescale coordinates.
    sample(wind, point(space('Ridge', 'km'), 5, 2))
    // @ts-expect-error The temperature reading cannot act as a length.
    difference(height, outside)
    // @ts-expect-error Only lengths are valid horizontal coordinates.
    space('Weather', 'K')
  }
})
test('The compiled field owns its samples. Values at the edge, ties and outside positions have explicit policies', () => {
  const source = structuredClone(rock)
  const plan = compileField(source)
  assert.deepEqual(fieldSchema.parse(plan.ir), source)
  assert.equal(Object.isFrozen(plan.ir.values), true)
  source.values[0] = -999
  assert.deepEqual(value(plan.read(point(ridge, -10, 0))), quantity('m', 100))
  assert.deepEqual(value(plan.read(station)), quantity('m', 150))
  assert.deepEqual(plan.bounds, { unit: 'm', min: 100, max: 180 })
  const outside = point(ridge, 100, 10)
  const problem = failure(plan.read(outside), 'field.outside', ['x'])
  assert.equal(problem.phase, 'runtime')
  assert.equal(problem.context.max, 10)
  const again = pipe(
    compileFieldResult(rock),
    flatMap((p) => p.read(station)),
  )
  assert.deepEqual(value(again), quantity('m', 150))
  const edge = scalarField(sites, 'm', rock.values, { filter: 'nearest', edge: 'clamp' })
  assert.deepEqual(value(measureResult(sample(edge, outside))), quantity('m', 180))
  assert.deepEqual(value(measureResult(sample(edge, station))), quantity('m', 180))
  const smooth = scalarField(sites, 'm', rock.values, { filter: 'monotone' })
  assert.deepEqual(value(measureResult(sample(smooth, point(ridge, 0, 2)))), quantity('m', 140))
  assert.deepEqual(
    value(compileField(smooth).read(station)),
    value(measureResult(sample(smooth, station))),
  )
})
test('Invalid grids, frames and cells are data with the original operand path', () => {
  const sampleData = sample(wind, station)
  const hand = (at: unknown) => measureResult({ kind: 'sample', field: wind, at })
  failure(hand(point(space('Beach', 'm'), 0, 0)), 'field.space', ['at', 'space', 'id'])
  failure(hand(point(space('Ridge', 'km'), 0, 0)), 'unit.mismatch', ['at', 'space', 'unit'])
  failure(measureResult(convert(sample(wind, point(ridge, 0, 5)), 'K')), 'field.outside', [
    'source',
    'at',
    'z',
  ])
  failure(hand(point(ridge, Number.NaN, 4)), 'schema.invalid', ['at', 'x'])
  failure(compileFieldResult({ ...wind, values: [10] }), 'schema.invalid', ['values'])
  failure(compileFieldResult({ ...wind, values: [10, 11, 12, 13] }), 'field.shape', ['values'])
  failure(compileFieldResult({ ...wind, lattice: { ...sites, z: axis(1, 1, 2) } }), 'field.axis', [
    'lattice',
    'z',
    'max',
  ])
  failure(compileFieldResult({ ...wind, lattice: { ...sites, x: axis(1, 2, 1) } }), 'schema.invalid', [
    'lattice',
    'x',
    'count',
  ])
  const wrong = { ...wind, values: [-10, -5, 0, -300, 3, 8] }
  const data = { kind: 'convert', to: 'K', source: { ...sampleData, field: wrong } }
  const issue = failure(measureResult(data), 'unit.absoluteZero', ['source', 'field', 'values', 3])
  const text = value(declarationWriter('yaml')(data))
  const doc = declarationSource(text, 'yaml')
  assert.deepEqual(value(doc.read()), data)
  const [span] = doc.diagnose(issue)
  assert.equal(text.slice(span.start.offset, span.end.offset), '-300')
  const malformed = Object.defineProperty([...wind.values], 2, {
    get() {
      assert.fail('getter called')
    },
  })
  failure(compileFieldResult({ ...wind, values: malformed }), 'declaration.value', ['values', 2])
  failure(compileFieldResult({ ...wind, values: [-10, -5, 0, Infinity, 3, 8] }), 'schema.invalid', [
    'values',
    3,
  ])
})
