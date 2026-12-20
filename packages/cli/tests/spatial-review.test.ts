import assert from 'node:assert/strict'
import test from 'node:test'
import { axis, lattice, point, sample, scalarField, space } from '../../../src/engine/field/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli } from './process.js'

const ridge = space('Ridge', 'm')
const wind = scalarField(lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2)), 'degC', [-10, -5, 0, -2, 3, 8])

test('a spatial field and a temperature reading share the Studio response and coordinate diagnostics', () => {
  for (const source of [wind, sample(wind, point(ridge, 5, 2))]) {
    const text = JSON.stringify(source)
    const preview = reviewSource({ name: 'wind.field.json', text, format: 'json', through: 2 })
    if (!preview.ok) assert.fail(JSON.stringify(preview.error))
    const { ok: _, ...view } = preview
    const inspected = cli(['preview', 'source', '--stdin', '--at', '2s'], 0, text)
    assert.deepEqual(inspected.value, view)
  }
  const invalid = cli(
    ['validate', 'source', '--stdin'],
    1,
    JSON.stringify({ ...wind, values: [-10, -5, 0, -304, 3, 8] }),
  )
  assert.equal(invalid.error.code, 'unit.absoluteZero')
  assert.deepEqual(invalid.error.path, ['values', 3])
})
