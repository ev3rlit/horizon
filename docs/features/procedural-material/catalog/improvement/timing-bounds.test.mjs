import test from 'node:test'
import assert from 'node:assert/strict'
import { bounds, characterize } from './timing-bounds.mjs'
test('The 570th observation has a finite upper bound at 30 missing, not 31', () => {
  const set = (count) => Array.from({ length: 600 }, (_, i) => (i < count ? null : i + 1))
  assert.deepEqual(bounds(set(30), 570), {
    n: 600,
    rank: 570,
    missing: 30,
    over: 30,
    lower: 570,
    upper: 600,
  })
  assert.equal(bounds(set(31), 570).upper, null)
  assert.equal(bounds(set(600), 20).lower, 0)
  assert.throws(() => bounds([1, NaN, 2], 10))
  assert.throws(() => bounds([1, -1, 2], 10))
})
test('Known overruns set a hard lower bound on p95 without any assumption about saturation', () => {
  const trial = (n) => [...Array(n).fill(18), ...Array(400 - n).fill(15), ...Array(200).fill(null)]
  const r = characterize([trial(30), trial(31), trial(32)], 16.67)
  assert.deepEqual(
    r.data.map((x) => x.lower),
    [15, 18, 18],
  )
  assert.equal(r.exceededEvenAtZero, true)
  assert.equal(r.maxMedian, null)
  for (const t of [0, 7, 40, 1000]) {
    const observed = bounds(
      trial(31).map((x) => x ?? t),
      16.67,
    )
    assert.ok(observed.lower >= r.minMedian)
  }
})
