import assert from 'node:assert/strict'
import test from 'node:test'
import { eligible, spread, percentile, summarize } from './report.mjs'

test('the 95th percentile uses rank, and variation is the full five-run range', () => {
  assert.equal(
    percentile(
      Array.from({ length: 20 }, (_, i) => 20 - i),
      0.95,
    ),
    19,
  )
  assert.deepEqual(spread([5, 1, 4, 2, 2]), { median: 2, min: 1, max: 5, range: 4 })
  assert.throws(() => spread([1, 2, 3]))
  assert.throws(() => percentile([NaN], 0.95))
})
test('a failed worker load blocks larger descendants of that axis', () => {
  const earlier = [{ pass: true }, { pass: true }, { pass: false }, { pass: false }]
  assert.equal(eligible('h5', 3, earlier), true)
  for (const index of [4, 5]) assert.equal(eligible('h5', index, earlier), false)
  assert.equal(eligible('h4', 1, earlier), true)
})
test('a single resource leak or a different trace fails even when tail times are low', () => {
  const row = {
    interval: 1,
    clients: 2,
    samples: Array(48).fill(2),
    rssMiB: 31,
    bytes: [
      { sent: 64, received: 65536 },
      { sent: 64, received: 65536 },
    ],
    peakPending: 1,
    peakRequests: 2,
    subscriptions: 2,
    remaining: 0,
    verified: { positions: [3, 5, 2, 0], corrections: 12, orders: 48 },
  }
  const rows = Array.from({ length: 5 }, () => structuredClone(row))
  assert.ok(summarize('h4', 0, rows).pass)
  rows[0].rssMiB = 1025
  assert.deepEqual(summarize('h4', 0, rows).missed, ['peakMiB'])
  rows[0].remaining = 1
  assert.throws(() => summarize('h4', 0, rows))
  rows[0].remaining = 0
  rows[4].verified.positions[1] = 8
  assert.throws(() => summarize('h4', 0, rows))
})
