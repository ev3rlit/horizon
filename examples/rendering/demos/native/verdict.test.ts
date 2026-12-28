import test from 'node:test'
import assert from 'node:assert/strict'
import { measure, difference, quantiles } from './verdict.mjs'

test('observations join by submission excluding warm-up and preserving missing reasons', () => {
  const obs = (frame: number, gpu: number | null, missing?: string) => ({ frame, gpu, missing })
  const raw = {
    warm: 1,
    frames: 2,
    wall: 100,
    width: 16,
    height: 16,
    rows: [-1, 0, 1].map((n) => ({
      n,
      time: (n + 1) / 60,
      submission: [n + 70],
      cpu: 1,
      submitted: 0,
      complete: 70,
      passes: 4,
      metrics: {},
      render: [16, 16],
      canvas: [16, 16],
      output: [16, 16],
    })),
    observations: [obs(71, null, 'disjoint'), obs(69, 500), obs(70, 7.5)],
  }
  const result = measure(raw)
  assert.deepEqual(result.gpu, { n: 1, p50: 7.5, p95: 7.5, mean: 7.5 })
  assert.deepEqual(result.missing, { disjoint: 1 })
  assert.equal(result.throughput, 20)
  assert.throws(() => measure({ ...raw, observations: [...raw.observations, obs(70, 1)] }), /duplicate/)
  assert.throws(() => measure({ ...raw, observations: [obs(20, 1)] }), /orphan/)
  assert.equal(quantiles([9, 1, 5, 3]).p50, 3)
})
test('the final-frame comparison excludes alpha, counts channel maxima and rejects blank output', () => {
  const image = (data: number[]) => ({ width: 2, height: 1, data })
  const a = image([0, 1, 2, 255, 3, 4, 5, 255]),
    b = image([0, 1, 2, 20, 3, 4, 11, 255])
  const d = difference(a, b)
  assert.equal(d.changed, 1)
  assert.equal(d.over2Percent, 50)
  assert.equal(d.p99, 6)
  assert.equal(d.meanAbsolute, 1)
  assert.throws(() => difference(a, image(new Array(8).fill(0))), /blank/)
})
