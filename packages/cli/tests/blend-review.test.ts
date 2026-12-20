import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import { compileBlendTree, inspectBlendTree } from '../../../src/engine/animation/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli, root } from './process.js'

const file = 'packages/cli/examples/gait.blendTree.yaml'
const raw = readFileSync(root + file, 'utf8')
const plan = compileBlendTree(parse(raw))

test('source validation and preview agree with Studio at every stop including the reordered middle clip', () => {
  const checked = cli(['validate', 'source', '-f', file]).value
  assert.deepEqual(checked.blendTree, inspectBlendTree(plan))
  const profile = z.fromJSONSchema(cli(['get', 'schema', 'blend-preview']).value)
  const schema = z.fromJSONSchema(
    cli(['get', 'schema', 'response', '--resource', 'source', '--verb', 'preview']).value,
  )
  for (const [text, format] of [
    [raw, 'yaml'],
    [JSON.stringify(plan.ir), 'json'],
  ] as const) {
    const expected = reviewSource({ name: '-', text, format, through: 0.5 })
    if (!expected.ok) assert.fail(JSON.stringify(expected.error))
    const { ok: _, ...rest } = expected
    const answer = cli(['preview', 'source', '--stdin', '--at', '500ms', '--read-only'], 0, text)
    assert.deepEqual(answer.value, rest)
    const preview = answer.value.blendTree.preview
    assert.deepEqual({ ok: true, value: preview }, plan.preview(0.5))
    assert.deepEqual(preview.channels, [
      { id: 'heel', unit: 'm', values: [0, 0.125, 0.375] },
      { id: 'angle', unit: 'deg', values: [-10, 20, 60] },
    ])
    assert.ok(profile.safeParse(preview).success)
    assert.ok(schema.safeParse(answer).success)
    preview.channels[1].values[0] = '-10deg'
    assert.equal(profile.safeParse(preview).success, false)
    assert.equal(schema.safeParse(answer).success, false)
  }
})
test('nested completion, first declaration lookup, and stop diagnostics respect the original cursor and line endings', () => {
  const input = '\uFEFF# 👟 동작\r\n' + raw.replaceAll('\n', '\r\n')
  const base = ['source', '--stdin', '--input-format', 'yaml']
  const match = String(input.lastIndexOf('heel') + 2)
  const [origin] = cli(['resolve', ...base, '--offset', match], 0, input).value
  assert.deepEqual(origin.path, ['stops', 0, 'clip', 'channels', 0, 'id'])
  assert.equal(input.slice(origin.start, origin.end), 'heel')
  const names = cli(['complete', ...base, '--offset', match], 0, input).value
  assert.deepEqual(
    names.map((item: { label: string }) => item.label),
    ['heel'],
  )
  const bad = input.replace('value: 10.8', 'value: 0')
  const diagnostics = cli(['diagnose', ...base], 0, bad).value.diagnostics
  const error = cli(['preview', ...base], 1, bad)
  assert.equal(error.error.code, 'animation.stopOrder')
  assert.deepEqual(diagnostics[0].source, ['stops', 1, 'at'])
  assert.deepEqual(error.locations[0], diagnostics[0])
  assert.match(bad.slice(diagnostics[0].start.offset, diagnostics[0].end.offset), /kind: convert/)
})
