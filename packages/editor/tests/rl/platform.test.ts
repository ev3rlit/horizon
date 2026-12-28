import { test } from 'node:test'
import assert from 'node:assert/strict'
import { episodeReturns, metricSeries, plotSamples } from '../../src/rl/platform/series'
import type { Step } from '../../src/rl/platform/types'
import { analyze } from '../../src/rl/records/analyze'
import { history } from '../../src/rl/spellimals/history'
import { CanvasLibrary, spellimalsCanvas, trainingCanvas } from '../../src/panels/recipes'
import { readFileSync } from 'node:fs'

const first: Step = {
  key: 'a',
  slot: 'A',
  sessionRef: 's1',
  generation: 1,
  episode: 1,
  decision: 1,
  reward: 1,
  terminal: false,
}

test('Default layout contains only the six generic tools. Old references resolve to the example.', () => {
  const library = new CanvasLibrary()
  const basic = library.get(trainingCanvas)
  assert.equal(trainingCanvas.id, 'training-monitor')
  assert.deepEqual(
    basic.members.map((m) => m.panel.id),
    ['rl-session', 'rl-environments', 'rl-environment', 'rl-returns', 'rl-metrics', 'rl-checkpoints'],
  )
  assert.doesNotMatch(JSON.stringify(trainingCanvas), /Spellimals|전투|정책 비교|rl-hand|rl-replay/i)
  assert.equal(spellimalsCanvas.id, 'training-review')
  assert.equal(library.get(spellimalsCanvas).members.length, 14)
})
test('Closed returns follow source order with separate sessions, generations and episode boundaries', () => {
  const input = [
    first,
    { ...first, key: 'b', sessionRef: 's2', reward: 4, terminal: true },
    { ...first, key: 'c', generation: 2, reward: 6, terminal: true },
    { ...first, key: 'd', episode: 2, reward: 5, terminal: true },
    { ...first, key: 'e', decision: 2, reward: -3, terminal: true },
    { ...first, key: 'f', slot: 'B', reward: 30 },
    { ...first, key: 'g', slot: 'C', decision: 5, reward: 100, terminal: true },
  ]
  assert.deepEqual(
    episodeReturns(input, 2).map((p) => [p.step, p.value, p.mean]),
    [
      [2, 4, 4],
      [3, 6, 5],
      [4, 5, 5.5],
      [5, -2, 1.5],
    ],
  )
})
test('A portable history does not fabricate updates, missing metric values, or a sample decoder', async () => {
  const bytes = readFileSync(
    new URL(
      '../../../../docs/features/reinforcement-learning-editor/v3/record/training.json',
      import.meta.url,
    ),
  )
  const report = await analyze(new Map([['training.json', bytes]]))
  assert.equal(report.adapter, undefined)
  const training = report.training!
  assert.deepEqual(
    episodeReturns(training.steps).map((x) => x.value),
    [1, -0.5, 0.75, 1, 1.5, 1.25],
  )
  assert.deepEqual(metricSeries({ steps: [] }), [])
  assert.deepEqual(
    metricSeries({
      steps: [],
      metrics: [
        { step: 1, values: { cost: 1 } },
        { step: 7, values: { drift: 0 } },
      ],
    }),
    [
      ['cost', [{ step: 1, value: 1 }]],
      ['drift', [{ step: 7, value: 0 }]],
    ],
  )
})
test('Large plots preserve rare peaks, both endpoints and the order of coincident events', () => {
  const data = Array.from({ length: 100000 }, (_, i) => ({
    step: Math.floor(i / 3),
    value: i === 478 ? -1000 : i === 479 ? 500 : 0,
    mean: i === 480 ? 400 : i === 481 ? -42 : 0,
  }))
  const sampled = plotSamples(data, 344)
  assert.equal(sampled[0], data[0])
  assert.equal(sampled.at(-1), data.at(-1))
  assert(sampled.length < 1400)
  for (const i of [478, 479, 480, 481]) assert(sampled.includes(data[i]))
  assert(sampled.every((d, i) => !i || sampled[i - 1].step <= d.step))
})
test('A sample update after a journal gap has no known x coordinate', async () => {
  const report = await analyze(new Map())
  const base = {
    runId: 'r',
    attemptId: 'a',
    hostId: 'h',
    trainerId: 't',
    rolloutId: 0 as const,
    monotonicNs: '5',
    policyRevision: 1,
    normRevision: 1,
  }
  report.trainer = [
    { ...base, seq: 1, kind: 'Buffered', buffered: 12, rowIndex: 2, rows: [] },
    { kind: 'Gap', first: 2, last: 3 },
    { ...base, seq: 4, kind: 'UpdateSucceeded', durationMs: 2, metrics: { foo: 1 } },
  ]
  assert.deepEqual(history(report).metrics, [])
})
