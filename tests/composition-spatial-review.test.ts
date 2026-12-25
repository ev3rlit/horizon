import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter } from '../packages/engine/src/authoring'
import { type Result } from '../packages/engine/src/composition'
import { axis, lattice, point, sample, scalarField, space } from '../packages/engine/src/field'
import { languageTools } from '../packages/engine/src/language'
import { reviewer } from '../packages/engine/src/review'
import { reviewSource } from '../works/review'
import { celsius } from '../packages/engine/src/units'

const ridge = space('Ridge', 'm')
const sites = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const wind = scalarField(sites, 'degC', [-10, -5, 0, -2, 3, 8])
const tools = languageTools()
const studio = reviewer()

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
for (const format of ['json', 'yaml'] as const) {
  const write = (input: unknown) => ({
    name: 'ridge.field.' + format,
    format,
    text: value(declarationWriter(format)(input)),
  })
  test(
    format +
      ' · a spatial field has bounds, sampling choices, no runtime and no copy of its raw data in a review',
    () => {
      const file = write(wind)
      const field = {
        lattice: sites,
        filter: 'linear',
        edge: 'reject',
        bounds: { unit: 'degC', min: -10, max: 8 },
      }
      const checked = { ok: true, kind: 'scalarField', entities: 0, rules: 0, field }
      assert.deepEqual(studio.validate(file), checked)
      assert.deepEqual(tools.diagnostics(file), [])
      assert.deepEqual(reviewSource({ ...file, through: 10 }), {
        ...checked,
        time: 0,
        outputs: 0,
        recovered: 0,
      })
      const suggestions = (token: string) =>
        value(tools.complete(file, file.text.indexOf('"' + token + '"') + 1))
          .map((s) => s.label)
          .sort()
      assert.deepEqual(suggestions('linear'), ['linear', 'monotone', 'nearest'])
      assert.deepEqual(suggestions('reject'), ['clamp', 'reject'])
      assert.deepEqual(suggestions('m'), ['cm', 'km', 'm'])
      assert.ok(suggestions('degC').includes('K'))
      const expr = write(sample(wind, point(ridge, 5, 2)))
      const preview = reviewSource(expr)
      if (!preview.ok) assert.fail(JSON.stringify(preview.error))
      assert.deepEqual(preview.measure, celsius(1.5))
    },
  )
  test(format + ' · a broken cell, axis or station position is diagnosed at its authored leaf', () => {
    for (const [data, code, path, token] of [
      [{ ...wind, values: [-10, -5, 0, -301, 3, 8] }, 'unit.absoluteZero', ['values', 3], '-301'],
      [
        { ...wind, lattice: { ...sites, x: axis(-10, -20, 3) } },
        'field.axis',
        ['lattice', 'x', 'max'],
        '-20',
      ],
      [sample(wind, point(ridge, 50, 0)), 'field.outside', ['at', 'x'], '50'],
    ] as const) {
      const file = write(data)
      const invalid = reviewSource(file)
      if (invalid.ok) assert.fail(code)
      assert.equal(invalid.error.code, code)
      assert.deepEqual(tools.diagnostics(file), invalid.locations)
      const [at] = invalid.locations
      assert.deepEqual(at.source, path)
      assert.equal(file.text.slice(at.start.offset, at.end.offset), token)
    }
  })
}
