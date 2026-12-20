import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { reviewer, controllerReviewSchema } from '../../../src/engine/review.js'
import { parse } from 'yaml'
import { cli, root } from './process.js'

const file = 'packages/cli/examples/deck.controller.yaml'
const input = 'packages/cli/examples/cross.move.yaml'
const preview = ['preview', 'source', '-f', file, '--move']
test('source previews and controller explanations resolve exactly the same edits and first impact', () => {
  const direct = cli(['explain', 'controller', '-f', file, '--input', input]).value
  const view = cli([...preview, input]).value
  assert.equal(view.kind, 'controller')
  assert.deepEqual(controllerReviewSchema.parse(view.controller), direct)
  const request = {
    name: file,
    text: readFileSync(root + file, 'utf8'),
    format: 'yaml' as const,
    move: parse(readFileSync(root + input, 'utf8')),
  }
  assert.deepEqual({ ok: true, ...view }, reviewer().preview(request))
  const validation = cli(['validate', 'source', '-f', file]).value
  assert.equal(validation.valid, true)
  assert.deepEqual(validation.controller.obstacles, direct.obstacles)
  assert.equal(validation.controller.movement, undefined)
})

test('rejected movement identifies the file to fix and its related declaration', () => {
  const x = readFileSync(root + input, 'utf8')
  const overlap = cli([...preview, '-'], 1, x.replace('x: 1', 'x: 3'))
  assert.equal(overlap.error.code, 'controller.overlap')
  assert.deepEqual(overlap.error.path, ['move', 'from'])
  assert.deepEqual(
    overlap.locations.map((l: { file: string }) => l.file),
    ['-', file],
  )
  assert.deepEqual(overlap.locations[0].source, ['from'])
  assert.deepEqual(overlap.locations[1].source, ['parts', 0, 'parts', 3, 'obstacle'])
  const wrong = cli([...preview, '-'], 1, x.replace('Deck', 'Bay'))
  assert.equal(wrong.error.code, 'field.space')
  assert.equal(wrong.locations.length, 1)
  assert.equal(wrong.locations[0].file, '-')
  assert.deepEqual(wrong.locations[0].source, ['from', 'space', 'id'])
  const malformed = cli([...preview, '-'], 1, x.replace('x: 1', 'x: east'))
  assert.equal(malformed.error.code, 'schema.invalid')
  assert.deepEqual(malformed.locations[0].source, ['from', 'x'])
  assert.equal(cli([...preview, input, '--controls', input], 1).error.code, 'input.conflict')
  assert.equal(cli([...preview, input, '--measure', input], 1).error.code, 'input.conflict')
})
