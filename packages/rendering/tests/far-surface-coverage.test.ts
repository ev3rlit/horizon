import assert from 'node:assert/strict'
import { test } from 'node:test'
import { areaMip, coverage, maskPyramid, sampleMask, thresholdMip, support } from '../src/far/surface'

function mask(n: number, uniform = false) {
  return Array.from({ length: 100 }, (_, i) => ({
    alpha: uniform ? 0.3 : Number(i < n),
    linear: [2, 1, 1] as const,
    depth: 1 + i,
  }))
}

test('T6: threshold once, conserve conditional radiance, retain evidence separately from a sampled hit', () => {
  for (const [n, uniform, expected] of [
    [20, false, 0.2],
    [30, false, 0.3],
    [30, true, 0],
  ] as const) {
    const levels = maskPyramid(10, 10, mask(n, uniform), { cutoff: 0.5 })
    for (const level of levels) {
      const t = areaMip(level.data)
      const outcome = coverage(t, { mode: 'fixed', u: 0.12 })
      assert.equal(outcome.occupancy, expected)
      assert.equal(outcome.conditionalRGB[0], expected > 0 ? 2 : 0)
      assert.equal(outcome.fullyOpaque, false)
      assert.equal(outcome.known, true)
      assert.equal(outcome.hit, expected > 0)
      assert.equal(t.integral[0] / t.mass, 2 * expected)
    }
  }
  assert.equal(coverage(areaMip([]), { mode: 'fixed', u: 0.1 }).known, false)
  const coarse = maskPyramid(10, 10, mask(30, true), 'area').at(-1)!.data[0]
  assert.ok(Math.abs(coverage(coarse, { mode: 'fixed', u: 0.1 }).occupancy - 0.3) < 1e-12)
})

test('T6: odd overlap, full proof, shared stochastic decision for depth, color, shadow and probe', () => {
  const m = mask(5).slice(0, 15)
  const [, , last] = maskPyramid(5, 3, m, { cutoff: 0.5 })
  const top = last.data[0]
  assert.equal(top.covered, 5)
  assert.equal(top.mass, 15)
  for (const mode of ['hashed', 'stochastic'] as const) {
    let hits = 0
    for (let i = 0; i < 16384; i++) {
      const p = [i % 128, i >> 7] as const
      const policy = { mode, pixel: p, phase: 0, seed: 413, uv: p, width: 1 }
      const depth = coverage(top, policy)
      if (depth.hit) hits++
      for (let j = 0; j < 3; j++) assert.equal(coverage(top, policy).hit, depth.hit)
    }
    assert.ok(Math.abs(hits / 16384 - 1 / 3) < 0.02)
  }
  assert.equal(maskPyramid(5, 3, mask(15).slice(0, 15), { cutoff: 0.5 }).at(-1)!.data[0].full, true)
})

test('T6: subpixel union, achievable correction and comparison MSAA', () => {
  assert.equal(
    support(
      [
        [0, 0, 0.94, 1],
        [0.5, 0, 1, 1],
      ],
      [0, 0, 1, 1],
    ).visibleArea,
    1,
  )
  assert.equal(thresholdMip([0.3], 0.3, 0.5).maxAreaError, 0.3)
  assert.equal(thresholdMip([0.2, 0.1], 0.5, 0.5).gain, 2.5)
  assert.equal(sampleMask(0.5, 4), 3)
  assert.throws(() => sampleMask(0.5, 1))
})
