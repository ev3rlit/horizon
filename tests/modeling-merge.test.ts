import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileModelSource,
  evaluateModel,
  modeling,
  type EvaluatedModel,
  type SurfaceSource,
} from 'everlight-engine/modeling'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { value } from './support/operation.js'

test('The modeling entry point evaluates a motion ribbon directly', () => {
  const source = modeling.source('flag', [
    {
      key: 'cloth',
      origin: 'pole',
      edge: 'top',
      width: 1,
      sections: [{ key: 'fly', length: 2, end: 'bottomRight', edge: 'topRight' }],
    },
  ])
  const flag: EvaluatedModel<SurfaceSource> = evaluateModel(source)
  assert.deepEqual(flag.geometry, modeling.evaluate(source).geometry)
  assert.equal(flag.spans[0].length, 2)
})

test('The same entry point evaluates a compiled workshop plan through Result', () => {
  const plan = value(compileModelSource(armorSource('query')))
  const armor: EvaluatedModel = value(evaluateModel(plan, undefined, { preview: true }))
  assert.equal(armor.plan, plan)
  assert.deepEqual(
    armor.parts.map((part) => part.id),
    ['port', 'starboard'],
  )
})
