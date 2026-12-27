import assert from 'node:assert/strict'
import test from 'node:test'
import { armorSource } from '../../../examples/procedural-modeling/armor.js'
import { reviewer } from '../../engine/src/review.js'
import { disc, model } from '../../engine/src/modeling/index.js'
import { cli } from './process.js'

test('P0-A/C: CLI and SDK link the same document and distinguish syntax from a zero-width disc', () => {
  const input = armorSource('query')
  input.program.compose.reverse()
  const text = JSON.stringify(input)
  const current = reviewer().validate({ name: 'armor.json', text, format: 'json' })
  assert.ok(current.ok)
  const summary = cli(['validate', 'source', '--stdin'], 0, text).value.model
  assert.deepEqual(summary, current.model)
  assert.ok(summary?.selections)
  assert.equal(summary.prototypes, 1)
  assert.equal(summary.instances, 2)
  assert.equal(summary.selections[0].area, 60)
  for (const innerRadius of [0, 1]) {
    const text = JSON.stringify(model(disc({ radius: 1, innerRadius })))
    const result = cli(['validate', 'source', '--stdin'], innerRadius, text)
    if (innerRadius === 0) assert.equal(result.value.kind, 'model3d')
    else {
      assert.equal(result.error.code, 'model.radius')
      assert.deepEqual(result.error.path, ['parts', 0, 'innerRadius'])
    }
  }
  const bad = JSON.stringify(input).replace('"width":10', '"width":-1')
  assert.deepEqual(cli(['validate', 'source', '--stdin'], 1, bad).error.path, [
    'program',
    'compose',
    3,
    'options',
    'width',
  ])
})
