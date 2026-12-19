import test from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  entity,
  component,
  game,
  at,
  when,
  seconds,
  fail,
  library,
  defineFeatureResult,
  ok,
  err,
  issue,
} from '../src/engine/composition'
import { reviewer } from '../src/engine/review'
import { reviewSource } from '../src/studio/source-review'

const features = library({
  stash: defineFeatureResult(z.strictObject({ stock: z.number() }), ({ stock }) =>
    stock >= 0
      ? ok(entity('Camp', component('stock', stock)))
      : err(issue('stock.negative', { kind: 'rejection', path: ['stock'] })),
  ),
})
const tools = reviewer({ features })
const request = (value: unknown) => ({
  name: 'camp.yaml',
  format: 'yaml' as const,
  text: stringify(value),
})

test('Validate links a declaration without running even a rule due at zero', () => {
  const doc = request(game(entity('Lift', when(at(seconds(0)), fail('lift.stopped')))))
  const validated = tools.validate(doc)
  assert.deepEqual(validated, { ok: true, kind: 'game', entities: 1, rules: 1 })
  const preview = tools.preview(doc)
  assert.deepEqual(preview, reviewSource(doc))
  if (preview.ok) assert.fail()
  assert.equal(preview.error.code, 'lift.stopped')
  assert.equal(preview.error.phase, 'runtime')
})
test('Headless tools preserve original locations and plugin causes in a supplied library', () => {
  const valid = request({ version: 1, compose: [features.use('stash', { stock: 3 })] })
  const invalid = request({ version: 1, compose: [features.use('stash', { stock: -9 })] })
  assert.deepEqual(tools.validate(valid), { ok: true, kind: 'features', entities: 1, rules: 0 })
  const missing = reviewer().validate(valid)
  if (missing.ok) assert.fail()
  assert.equal(missing.error.code, 'review.features')
  const result = tools.validate(invalid)
  assert.deepEqual(result, tools.preview(invalid))
  if (result.ok) assert.fail()
  const [outer, inner] = result.locations
  assert.equal(outer.code, 'feature.expand')
  assert.equal(inner.code, 'stock.negative')
  assert.deepEqual(inner.source, ['compose', 0, 'options', 'stock'])
  assert.equal(invalid.text.slice(inner.start.offset, inner.end.offset), '-9')
})
