import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as a from 'everlight-engine/observation/analysis'

test('A30 / actual serialized profile and objective in the contract / recompute the condensed example', async () => {
  const text = readFileSync('docs/features/spatial-analysis/contract.ko.md', 'utf8')
  const [profile, example, evaluation] = [...text.matchAll(/\x60{3}json\n([\s\S]*?)\n\x60{3}/g)].map(
    (m) => JSON.parse(m[1]),
  )
  const plan = a.compile(a.request(profile))
  assert.ok(plan.ok)
  const layout = {
    width: 10,
    height: 10,
    origin: [-5, -5] as const,
    axes: ['x', 'z'] as const,
    frame: 'ground',
  }
  const height = Array.from({ length: 100 }, (_, i) => (i % 10) + 0.5)
  const result = await a.execute(plan.value, {
    h: a.grid({ ...layout, quantity: 'height', role: 'elevation', unit: 'm', values: height }),
    v: a.grid({
      ...layout,
      quantity: 'ratio',
      role: 'moisture',
      unit: 'normalized',
      values: height.map((h) => 1 - h / 10),
    }),
  })
  assert.ok(result.ok)
  const restored = a.unpack(JSON.parse(JSON.stringify(a.pack(result.value))))
  assert.deepEqual(restored, result.value)
  const actual = restored.features.contrast,
    expected = example.features.contrast
  for (const k of ['state', 'unit', 'n', 'cutM', 'counts'] as const)
    assert.deepEqual(actual[k], expected[k])
  assert.equal(actual.mass, expected.massM2)
  const report = a.compare(restored, result.value)
  assert.equal(
    a.rows(report, {
      scale: [1, 1],
      region: [
        [0, 0],
        [10, 10],
      ],
      channel: 'moisture',
    }).rows.length,
    1,
  )
  assert.deepEqual(a.rows(report, { scale: [1, 2] }), { counts: { ok: 1 }, rows: [] })
  assert.equal(
    a.rows(report, {
      region: [
        [0, 0],
        [1, 1],
      ],
    }).rows.length,
    0,
  )
  for (const i of [0, 1]) assert.ok(Math.abs(actual.means![i] - expected.means[i]) < 1e-9)
  assert.ok(Math.abs(actual.value! - expected.value) < 1e-9)
  // A digest alone cannot make a malformed descriptor publishable.
  assert.throws(() => a.pack({ ...restored, features: { contrast: { ...actual, n: -1 } } }), /corrupt/)
  const rough = { unit: 'normalized', role: 'roughness' }
  const judgement = a.evaluate(evaluation, {
    'reference.contrast': { ...rough, value: -0.004961 },
    'candidate.contrast': { ...rough, value: -0.00635 },
    'terrain10.contrast': actual,
  })
  assert.deepEqual(
    judgement.checks.map((c) => c.status),
    ['fail', 'pass', 'need'],
  )
  assert.equal(judgement.score, null)
  assert.equal(judgement.status, 'fail')
})

test('A08 / uncertain references / do not approve point estimates across the tolerance', () => {
  const x = { unit: 'm', value: 1 }
  const r = { ...x, interval: [0.98, 1.02] as const }
  const meta = { schema: 'spatial-evaluation', version: 1 }
  const goal = { id: 'rough', unit: 'm', from: 'x', reference: 'r', max: 0.01, required: true }
  for (const distance of ['absolute@1', 'relative@1']) {
    const doc = { ...meta, checks: [{ ...goal, distance }] }
    assert.equal(a.evaluate(doc, { x, r }).status, 'need')
    assert.equal(a.evaluate(doc, { x, r: x }).status, 'pass')
    assert.equal(a.evaluate(doc, { x: { ...x, value: 5 }, r }).status, 'fail')
    assert.throws(() => a.evaluate(doc, { x, r: { ...r, value: 10 } }), /constraint/)
  }
})

test('A07 / constant field / identical samples retain distinct resampling lineage', () => {
  const layout = { width: 2, height: 2, step: [1, 1] as const, origin: [0, 0] as const }
  const input = { ...layout, unit: 'm', role: 'elevation', quantity: 'height', values: [1, 1, 1, 1] }
  const first = a.grid(a.resample(input, layout, 'categorical'))
  const second = a.grid(a.resample(input, layout, 'continuous'))
  assert.equal(first.stamp.content, second.stamp.content)
  assert.notEqual(first.stamp.lineage, second.stamp.lineage)
})
test('A08 / ten thousand candidates / candidate identity stays out of time-series labels', () => {
  const live = a.telemetry()
  try {
    for (let i = 1; i <= 10000; i++) {
      const id = 'candidate-' + i
      const report: a.Comparison = {
        schema: 'spatial-comparison',
        version: 1,
        key: id,
        reference: 'r',
        profile: 'p',
        rule: 'm',
        rows: [
          {
            feature: id,
            scale: [1, 1],
            channel: 'moisture',
            unit: 'normalized',
            state: 'ok',
            region: [
              [0, 0],
              [10, 10],
            ],
            reference: 0,
            candidate: i,
            delta: i,
            relative: null,
            distance: i,
            excess: i,
            change: null,
            previousDistance: null,
            evidence: ['r', id],
          },
        ],
      }
      live.publish(i, report, i, 10, () => {})
    }
    assert.equal(live.reader.read('ok'), 1)
    assert.equal(live.reader.read('bytes'), 10000)
    for (const k of ['ok', 'need', 'partial', 'undefined', 'bytes', 'elapsed']) {
      const series = live.reader.series(k)
      assert.equal(series.length, 1)
      assert.equal(Object.keys(series[0].labels).length, 0)
    }
  } finally {
    live.dispose()
  }
})
