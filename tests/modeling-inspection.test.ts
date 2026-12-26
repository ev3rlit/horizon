import assert from 'node:assert/strict'
import { test } from 'node:test'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import {
  compileInspector,
  modelPartInspector,
  modelSelectionInspector,
} from '../packages/engine/src/inspection/index.js'
import { inspectModel, openModelSource } from '../packages/engine/src/modeling/index.js'
import { reviewer } from '../packages/engine/src/review.js'
import { value } from './support/operation.js'

test('the model inspector reads the same topology and named selections as the source reviewer', () => {
  const parts = compileInspector(modelPartInspector())
  const faces = compileInspector(modelSelectionInspector())
  for (const stage of ['query', 'edited'] as const) {
    const input = armorSource(stage)
    const text = JSON.stringify(input)
    const document = reviewer().validate({ name: 'armor.json', format: 'json', text })
    assert.ok(document.ok)
    const summary = inspectModel(value(openModelSource(input)))
    assert.deepEqual(document.model, summary)
    assert.deepEqual(
      value(parts.read(summary.parts[1])).map((row) => row.value),
      ['starboard', '8 · 12 · 6', '240 m³'],
    )
    const roof = value(faces.read(summary.selections[0]))
    assert.equal(roof[0].value, 'port / roof.faces')
    assert.equal(roof[1].value, '1')
    if (stage === 'query') assert.equal(roof[2].value, '60 m²')
    else assert.equal(summary.parts[0].faces, 34)
  }
})
