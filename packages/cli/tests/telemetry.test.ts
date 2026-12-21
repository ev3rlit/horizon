import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  compileGame,
  expandGame,
  ref,
  telemetryReportSchema,
  causeReportSchema,
} from '../../../src/engine/composition/index.js'
import { gameFeatures } from '../../../works/library.js'
import { cli, expedition, replay, root } from './process.js'
import { join } from 'node:path'

test('SDK, JSON CLI and authoring locations agree on the causes of the expedition result', () => {
  const source = parse(readFileSync(join(root, expedition), 'utf8'))
  const inputs = JSON.parse(readFileSync(join(root, replay), 'utf8'))
  const sim = compileGame(expandGame(gameFeatures, source), { telemetry: { level: 'detail' } }).create({
    inputs,
  })
  sim.advanceTo(5.5)
  const expected = sim.explainCause(ref('Scout', 'speed'))
  assert.ok(expected.ok)
  const args = [expedition, '--replay', replay, '--at', '5.5s']
  const result = cli(['explain', 'cause', 'Scout.speed', ...args, '--locations']).value
  assert.deepEqual(causeReportSchema.parse(result.report), expected.value)
  assert.ok(
    result.locations.some(
      (row: { source: unknown[] }) => row.source[0] === 'compose' && row.source[1] === 0,
    ),
  )
  const telemetry = cli(['inspect', 'telemetry', ...args]).value
  assert.deepEqual(telemetryReportSchema.parse(telemetry), sim.telemetry())
  const partial = cli(['explain', 'cause', 'Scout.speed', ...args, '--capacity', '5']).value
  assert.equal(partial.coverage, 'partial')
  assert.ok(partial.omitted > 0)
  const summary = cli(['inspect', 'telemetry', ...args, '--level', 'summary']).value
  assert.equal(summary.metrics.changes, telemetry.metrics.changes)
  assert.deepEqual(summary.entries, [])
  sim.dispose()
})
