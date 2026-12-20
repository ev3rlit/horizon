import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import { compileTrack } from '../../../src/engine/animation/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli, root } from './process.js'

const file = 'packages/cli/examples/lift.track.yaml'
const text = readFileSync(root + file, 'utf8')
const data = parse(text)
const plan = compileTrack(data)
test('Studio and the service receive the same folded position and typed curve columns, only on preview', () => {
  const summary = cli(['validate', 'source', '-f', file]).value
  assert.equal(summary.kind, 'track')
  assert.ok(!('preview' in summary.track))
  const schema = z.fromJSONSchema(
    cli(['get', 'schema', 'response', '--resource', 'source', '--verb', 'preview']).value,
  )
  for (const [mode, input] of [
    ['yaml', text],
    ['json', JSON.stringify(data)],
  ] as const) {
    const report = reviewSource({ format: mode, text: input, name: '-', through: 1.75 })
    if (!report.ok) assert.fail(JSON.stringify(report.error))
    const { ok: _, ...view } = report
    const preview = cli(['preview', 'source', '--stdin', '--at', '1.75s', '--read-only'], 0, input)
    assert.deepEqual(preview.value, view)
    const curve = preview.value.track.preview
    assert.deepEqual({ ok: true, value: curve }, plan.preview(1.75))
    assert.equal(curve.position, 0.25)
    assert.equal(curve.value, 0.625)
    assert.deepEqual(curve.ticks, [0, 1000000])
    assert.deepEqual(curve.values, [0, 4])
    assert.ok(schema.safeParse(preview).success)
    curve.ticks[1] = 1.5
    assert.equal(schema.safeParse(preview).success, false)
  }
})
test('track authoring suggestions and diagnostics use the original UTF-16 cursor and the correct key', () => {
  const input = '\uFEFF# 🛗 승강대\r\n' + text.replaceAll('\n', '\r\n')
  const offset = String(input.indexOf('smoothStep'))
  const hints = cli(
    ['complete', 'source', '--stdin', '--input-format', 'yaml', '--offset', offset],
    0,
    input,
  )
  assert.deepEqual(hints.value.map(({ label }: { label: string }) => label).sort(), [
    'hold',
    'linear',
    'smoothStep',
  ])
  const damaged = input.replace('at: 1', 'at: 0')
  const issue = cli(['diagnose', 'source', '--stdin', '--input-format', 'yaml'], 0, damaged).value
    .diagnostics[0]
  const failure = cli(['preview', 'source', '--stdin', '--input-format', 'yaml'], 1, damaged)
  assert.equal(issue.code, 'animation.order')
  assert.deepEqual(issue.source, ['keys', 1, 'at'])
  assert.equal(damaged.slice(issue.start.offset, issue.end.offset), '0')
  assert.deepEqual(failure.locations[0], issue)
})
