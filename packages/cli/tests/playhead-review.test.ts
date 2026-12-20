import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { compilePlayhead, playhead, seekWhen } from '../../../src/engine/animation/index.js'
import {
  compileGameResult,
  event,
  field,
  game as assemble,
  numberInput,
  payload,
  ref,
} from '../../../src/engine/composition/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli, root } from './process.js'
const raw = readFileSync(root + 'packages/cli/examples/lift.playhead.yaml', 'utf8')
test('a source check never advances the local clock and preview agrees with Studio at both control edges', () => {
  const validation = cli(['validate', 'source', '--stdin'], 0, raw)
  assert.deepEqual(validation.value.playhead, { id: 'Lift', controls: 5 })
  const schema = z.fromJSONSchema(
    cli(['get', 'schema', 'response', '--resource', 'source', '--verb', 'preview']).value,
  )
  for (const [time, position, playing] of [
    [0, 0, true],
    [0.25, 250000, false],
    [0.75, 250000, true],
    [1, 500000, true],
  ] as const) {
    const expected = reviewSource({ name: '-', text: raw, format: 'yaml', through: time })
    if (!expected.ok) assert.fail(JSON.stringify(expected.error))
    const { ok: _, ...rest } = expected
    const preview = cli(['preview', 'source', '--stdin', '--at', String(time), '--read-only'], 0, raw)
    assert.deepEqual(preview.value, rest)
    assert.deepEqual(preview.value.playhead.state, { position, playing })
    assert.ok(schema.safeParse(preview).success)
    preview.value.playhead.state.position = 0.5
    assert.equal(schema.safeParse(preview).success, false)
  }
})
test('seek payload completion, source navigation and validation use the local event contract', () => {
  const destination = field('destination', numberInput(0, 10))
  const head = playhead('Cart', seekWhen(event('jump', destination), payload(destination)))
  const yaml = '\uFEFF# ⏱ 탐색\r\n' + stringify(head).replaceAll('\n', '\r\n')
  for (const [input, format] of [
    [yaml, 'yaml'],
    [JSON.stringify(head), 'json'],
  ] as const) {
    const pos = input.lastIndexOf('destination')
    const args = ['source', '--stdin', '--input-format', format, '--offset', String(pos + 4)]
    const definitions = cli(['resolve', ...args], 0, input).value
    assert.deepEqual(definitions[0].path, ['controls', 0, 'trigger', 'fields', 0, 'id'])
    const completed = cli(['complete', ...args], 0, input).value
    assert.deepEqual(
      completed.map((c: { label: string }) => c.label),
      ['destination'],
    )
    const failed = input.slice(0, pos) + 'typo' + input.slice(pos + 'destination'.length)
    const preview = cli(['preview', 'source', '--stdin'], 1, failed)
    const diagnostic = cli(['diagnose', 'source', '--stdin'], 0, failed).value.diagnostics[0]
    assert.equal(preview.error.code, 'input.unknownField')
    assert.deepEqual(diagnostic.source, ['controls', 0, 'seconds', 'field'])
    assert.deepEqual(preview.locations[0], diagnostic)
  }
})
test('exported peers can be linked later, while local validation points to the unresolved control', () => {
  const external = playhead('Cart', seekWhen(event('align'), ref('Stage', 'elapsed')))
  const wire = JSON.stringify(external)
  const error = cli(['validate', 'playhead', '--stdin'], 1, wire)
  assert.equal(error.error.code, 'composition.invalid')
  const lowered = compilePlayhead(external)
  const linked = compileGameResult(assemble(lowered.entity))
  assert.ok(!linked.ok)
  assert.deepEqual(error.error, linked.error)
  const [location] = error.locations
  assert.deepEqual(location.source, lowered.sourcePath(linked.error.path))
  assert.deepEqual(location.source, ['controls', 0, 'seconds', 'entity'])
  assert.equal(JSON.parse(wire.slice(location.start.offset, location.end.offset)), 'Stage')
  const cart = cli(['compile', 'playhead', '--stdin', '--emit', 'entity'], 0, wire).value
  const stage = parse(readFileSync(root + 'packages/cli/examples/stage.entity.yaml', 'utf8'))
  const game = cli(
    ['compose', 'game', '--stdin', '--with', 'packages/cli/examples/stage.entity.yaml'],
    0,
    JSON.stringify(cart),
  ).value
  assert.deepEqual(game.entities, [cart, stage])
})
