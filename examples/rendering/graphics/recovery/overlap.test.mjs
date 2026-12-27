import assert from 'node:assert/strict'
import test from 'node:test'
import { windows, run } from './overlap.mjs'
import { readFileSync } from 'node:fs'

test('separate a shared interval from the next completion and exclude idle holes', () => {
  const labels = ['volume.march', 'cloud.trace', 'atmosphere.aerial', 'other']
  const timing = {
    gpu: 0.000013,
    passes: [
      [0, 12, 18],
      [1, 9, 16],
      [2, 1, 5],
      [3, 1, 5],
    ],
  }
  const v = windows(labels, timing)
  assert.deepEqual([v.share, v.cloudEnd, v.fogEnd, v.airEnd], [4e-6, 7e-6, 2e-6, null])
  assert.throws(() => windows(labels, { ...timing, gpu: 0.000017 }))
  assert.throws(() => windows(labels, { ...timing, passes: timing.passes.slice(1) }))
})
test('all eight road baselines reproduce the overlap and per-trial tail membership', () => {
  const r = run()
  assert.deepEqual(
    r,
    JSON.parse(readFileSync('docs/features/graphics/v1/measurements/recovery/overlap.json')),
  )
  for (const v of Object.values(r)) {
    assert.equal(v.all.n, 1200)
    assert.equal(v.slow.n, 65)
    assert(v.slow.both95 <= v.slow.cloud95 && v.slow.both95 <= v.slow.fog95)
    assert.equal(v.tail.length, 5)
  }
})
