import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter } from '../packages/engine/src/authoring'
import { type Result } from '../packages/engine/src/composition'
import {
  axis,
  lattice,
  scalarField,
  space,
  surface,
  compileSurface,
  inspectSurface,
} from '../packages/engine/src/field'
import { languageTools } from '../packages/engine/src/language'
import { reviewer } from '../packages/engine/src/review'
import { reviewSource } from '../works/review'
import { quantity, convert } from '../packages/engine/src/units'

const ridge = space('Approach', 'm')
const sites = lattice(ridge, axis(-2, 2, 3), axis(0, 3, 2))
const ramp = scalarField(sites, 'm', [0, 1, 2, 0, 1, 2])
const floor = surface(ramp, convert(quantity('cm', 20), 'm'))
const tools = languageTools()
const engine = reviewer()
function unwrap<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
for (const format of ['json', 'yaml'] as const) {
  const file = (x: unknown) => ({
    name: 'approach.surface.' + format,
    format,
    text: unwrap(declarationWriter(format)(x)),
  })
  test(format + ' · a height surface compiles to compact inspector data with a typed footprint', () => {
    const doc = file(floor)
    const summary = engine.validate(doc)
    const surfaceInfo = inspectSurface(compileSurface(floor))
    const checked = { ok: true, kind: 'surface', entities: 0, rules: 0, surface: surfaceInfo }
    assert.deepEqual(summary, checked)
    assert.equal(surfaceInfo.radius.value, 0.2)
    assert.deepEqual(tools.diagnostics(doc), [])
    assert.deepEqual(reviewSource({ ...doc, through: 1 }), {
      ...checked,
      time: 0,
      outputs: 0,
      recovered: 0,
    })
    assert.deepEqual(
      unwrap(tools.complete(doc, doc.text.indexOf('linear')))
        .map((x) => x.label)
        .sort(),
      ['linear', 'monotone', 'nearest'],
    )
    assert.ok(!JSON.stringify(checked).includes('values'))
  })
  test(format + ' · every inspector locates the radius or field declaration that failed', () => {
    for (const [data, code, path] of [
      [{ ...floor, radius: quantity('cm', 1) }, 'unit.mismatch', ['radius', 'unit']],
      [{ ...floor, radius: quantity('m', 0) }, 'field.radius', ['radius', 'value']],
      [{ ...floor, field: { ...ramp, unit: 'km' } }, 'unit.mismatch', ['field', 'unit']],
      [{ ...floor, field: { ...ramp, values: [0, 0, 0, 0] } }, 'field.shape', ['field', 'values']],
    ] as const) {
      const doc = file(data)
      const result = reviewSource(doc)
      if (result.ok) assert.fail(code)
      assert.equal(result.error.code, code)
      assert.deepEqual(result.error.path, path)
      assert.deepEqual(result.locations, tools.diagnostics(doc))
      assert.equal(result.locations[0].match, 'exact')
    }
  })
}
