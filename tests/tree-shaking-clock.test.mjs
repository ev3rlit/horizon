import assert from 'node:assert/strict'
import test from 'node:test'
import { intervals } from '../scripts/tree-shaking-clock.mjs'

function marks(slow) {
  return Array.from({ length: 1000 }, (_, i) => [
    { message: 'call', ts: i * 20 },
    { message: 'end', ts: i * 20 + (i < slow ? 10 : 2) },
  ]).flat()
}

test('individual p95 uses the 950th duration, keeping unsorted microsecond pairs', () => {
  const sample = intervals(marks(51), 'call')
  assert.equal(sample.p95, 0.01)
  assert.equal(sample.raw.length, 1000)
  assert.deepEqual([sample.raw[0], sample.raw[999]], [0.01, 0.002])
  assert.equal(intervals(marks(50), 'call').p95, 0.002)
  const zero = marks(50)
  zero[1].ts = 0
  assert.equal(intervals(zero, 'call').zeros, 1)
})

test('incomplete, disordered and mismatched timestamps cannot count as samples', () => {
  assert.throws(() => intervals(marks(51).slice(1), 'call'))
  assert.throws(() => intervals(marks(51), 'empty'))
  for (const ts of [1, 19, 21.5]) {
    const sample = marks(51)
    sample[3].ts = ts
    assert.throws(() => intervals(sample, 'call'))
  }
})
