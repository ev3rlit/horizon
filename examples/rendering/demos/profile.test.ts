import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { timeline, type Observation, windowSize } from './profile'

function observation(frame: number, now = frame * 10, timed?: number, generation = 1): Observation {
  return {
    now,
    cpu: frame + 1,
    wait: frame * 2,
    report: {
      frame,
      renderSize: [1280, 720],
      metrics: { 'render.draw.calls': 4, 'render.geometry.triangles': 6, 'render.draw.uncounted': 1 },
      passes: [
        { pass: 'water', feature: 'waves', cpu: 2, gpu: timed === undefined ? null : 4, state: 'ran' },
        {
          pass: 'cached',
          feature: 'waves',
          cpu: 10,
          gpu: timed === undefined ? null : 5,
          state: 'fresh',
        },
      ],
      timing:
        timed === undefined
          ? null
          : { frame: timed, submission: timed + 10, deviceGeneration: generation, gpu: 6, passes: [] },
    },
  }
}

test('the following RAF closes a sample, including the prior submission wait', () => {
  const t = timeline()
  t.record(observation(1, 12))
  assert.equal(t.read().summary, null)
  t.record(observation(2, 22))
  t.record(observation(3, 52))
  const { samples, summary } = t.read()
  assert.deepEqual(
    samples.map((s) => [s.frame, s.ms, s.wait, s.cpu]),
    [
      [1, 10, 2, 2],
      [2, 30, 4, 3],
    ],
  )
  assert.equal(summary?.fps, 50)
  assert.equal(summary?.p95, 30)
  assert.equal(summary?.gpu, null)
  assert.equal(summary?.gpuSamples, 0)
  assert.equal(summary?.passSource, 'CPU')
  assert.deepEqual(summary?.top, [{ name: 'water', ms: 2 }])
  const s = samples[0]
  assert.deepEqual([s.draws, s.triangles, s.uncounted, s.passes], [4, 6, 1, 1])
})

test('late GPU reports match a local frame once and keep overlapping passes separate', () => {
  const t = timeline()
  for (const [i, timed] of [undefined, undefined, 2, 1, 2, 99].entries())
    t.record(observation(i + 1, (i + 1) * 10, timed))
  const { samples, summary } = t.read()
  assert.deepEqual(
    samples.map((s) => s.submission),
    [11, 12, undefined, undefined, undefined],
  )
  assert.equal(summary?.gpuSamples, 2)
  assert.equal(summary?.gpu, 6)
  assert.deepEqual(summary?.top, [
    { name: 'cached', ms: 5 },
    { name: 'water', ms: 4 },
  ])
  assert.deepEqual(t.read('CPU').summary?.top, [{ name: 'water', ms: 2 }])
  assert.equal(t.read('CPU').summary?.gpuSamples, 2)
})

test('measure only the last 120 complete frames, using the nearest rank for P95', () => {
  const t = timeline()
  let now = 0
  for (let i = 0; i <= windowSize + 1; i++) {
    now += i === 1 ? 9999 : i - 1 || 1
    t.record(observation(i, now + 1))
  }
  const { samples, summary } = t.read()
  assert.equal(samples.length, 120)
  assert.equal(summary?.ms, 60.5)
  assert.equal(summary?.p95, 114)
  assert.equal(samples[0].frame, 1)
})

test('timing discontinuities, device replacement, resize and reset begin a new sample window', () => {
  const t = timeline()
  t.record(observation(1, 10, 1))
  t.record(observation(2, 20, 2))
  assert.equal(t.read().summary?.gpu, 6)
  t.record(observation(3, 30, 2, 2))
  assert.equal(t.read().summary, null)
  t.record(observation(4, 40, 1, 2))
  assert.equal(t.read().summary?.gpu, null)
  const resized = observation(5, 50)
  t.record({ ...resized, report: { ...resized.report, renderSize: [900, 400] } })
  assert.equal(t.read().summary, null)
  t.record(observation(6, 60))
  t.record(observation(7, 60))
  assert.equal(t.read().summary, null)
  t.record(observation(1, 70))
  assert.equal(t.read().summary, null)
  t.reset()
  t.record(observation(2, 10000))
  assert.equal(t.read().summary, null)
})

test('camera geometry counters do not conflate indirect visibility with direct draws', () => {
  const t = timeline()
  const row = observation(1)
  t.record({
    ...row,
    report: {
      ...row.report,
      metrics: { ...row.report.metrics, 'render.geometry.counters.triangles': 938 },
    },
  })
  t.record(observation(2))
  const sample = t.read().samples[0]
  assert.equal(sample.cameraTriangles, 938)
  assert.equal(sample.triangles, 6)
  assert.equal(sample.uncounted, 1)
})

test('a delayed display total replaces neither a different display nor an absent receipt', () => {
  const history = timeline()
  const cost = {
    gpu: null as number | null,
    missing: 'pending' as string | null,
    passes: { 'B/terrain': 2 },
    submissions: [{ submission: 47, view: 'B' }],
  }
  history.record({ ...observation(1, 10, 1), cost })
  history.record(observation(2, 20))
  assert.equal(history.read().samples[0].gpu, null)
  cost.gpu = 8
  cost.missing = null
  assert.equal(history.read().samples[0].gpu, 8)
  assert.equal(history.read().samples[0].submission, 47)
  assert.equal(history.read().samples[0].gpuPass['B/terrain'], 2)
})
