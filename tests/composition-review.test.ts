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
} from '../packages/engine/src/composition'
import { reviewer } from '../packages/engine/src/review'
import { reviewSource } from '../works/review'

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

test('Each source review can bind its own exact dependency set without changing the default library', async () => {
  const { gamePlugins } = await import('../works/plugins')
  const { readFileSync } = await import('node:fs')
  const editor = reviewer({ registry: gamePlugins, features })
  const source = (file: string) => ({
    name: 'same.yaml',
    format: 'yaml' as const,
    text: readFileSync('works/' + file, 'utf8'),
  })
  const document = source('orchard.scenario.yaml')
  const plugins = source('orchard.plugins.yaml')
  const selected = { ...document, plugins }
  const result = editor.validate(selected)
  assert.equal(result.ok, true)
  if (!result.ok) assert.fail()
  assert.deepEqual(
    result.plugins?.packages.map((p) => p.id),
    ['simulation.forest', 'gameplay.harvest', 'genre.orchard'],
  )
  const preview = editor.preview({ ...selected, through: 3 })
  assert.deepEqual(preview, { ...result, time: 3, outputs: 2, recovered: 0 })
  assert.deepEqual(preview, reviewSource({ ...selected, through: 3 }))
  const uninjected = tools.validate(selected)
  if (uninjected.ok) assert.fail()
  assert.equal(uninjected.error.code, 'review.registry')
  assert.equal(uninjected.document, 'plugins')
  const invalidTarget = editor.validate({ ...request(game(entity('Quay'))), plugins })
  if (invalidTarget.ok) assert.fail()
  assert.equal(invalidTarget.error.code, 'review.target')
  const limited = editor.preview({ ...document, plugins: source('grove.plugins.yaml') })
  if (limited.ok) assert.fail()
  assert.equal(limited.error.code, 'schema.invalid')
  assert.deepEqual(limited.locations[0].source, ['compose', 1, 'use'])
  assert.equal(limited.document, undefined)
  const removed = editor.preview(document)
  if (removed.ok) assert.fail()
  assert.deepEqual(removed.locations[0].source, ['compose', 0, 'use'])
  assert.deepEqual(
    editor.validate(request({ version: 1, compose: [features.use('stash', { stock: 3 })] })),
    {
      ok: true,
      kind: 'features',
      entities: 1,
      rules: 0,
    },
  )
})
test('Selection failures precede the main parser and invalid provider options retain their cause and precise source', () => {
  const doc = {
    name: 'grove.yaml',
    format: 'yaml' as const,
    text: 'version: 1\ncompose:\n  - use: grove\n    options: {id: Pear, trees: 20, capacity: 2}\n',
  }
  const file = {
    name: 'grove.yaml',
    format: 'yaml' as const,
    text: 'kind: plugins\r\nversion: 1\r\nrequires:\r\n  - {id: simulation.missing, version: 1}\r\n',
  }
  const missing = reviewSource({ ...doc, text: '{{', plugins: file })
  if (missing.ok) assert.fail()
  assert.equal(missing.error.code, 'plugin.missing')
  assert.equal(missing.document, 'plugins')
  const [where] = missing.locations
  assert.equal(
    file.text.slice(where.start.offset, where.end.offset),
    '{id: simulation.missing, version: 1}',
  )
  const syntax = reviewSource({ ...doc, plugins: { ...file, text: '{' } })
  if (syntax.ok) assert.fail()
  assert.equal(syntax.document, 'plugins')
  const failed = reviewSource({
    ...doc,
    plugins: { ...file, text: file.text.replace('missing', 'forest') },
  })
  if (failed.ok) assert.fail()
  assert.equal(failed.document, undefined)
  assert.equal(failed.error.code, 'feature.expand')
  assert.equal(failed.error.cause?.code, 'grove.capacity')
  assert.deepEqual(failed.error.cause?.context, { trees: 20, capacity: 2 })
  const second = failed.locations[1]
  assert.equal(doc.text.slice(second.start.offset, second.end.offset), '20')
  assert.equal(second.parent, 0)
})
