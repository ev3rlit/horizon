import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summary, paired } from './pairs'

test('a control pair requires a qualified clock and both the p50 gain and p95 cap', () => {
  const leg = (p50: number, p95: number, count = 120) =>
    Array.from({ length: 120 }, (_, i) => {
      const time = i < 113 ? p50 : p95
      return { seq: 120 + i, idleMs: time, requestMs: time + 0.1, valid: i < count }
    })
  const a = summary(leg(100, 100))
  const b = summary(leg(95, 110, 114))
  assert.ok(paired(a, b, true).pass)
  assert.ok(!paired(a, b, false).pass)
  assert.ok(!paired(a, summary(leg(95, 111)), true).pass)
  assert.ok(!paired(a, summary(leg(96, 100)), true).pass)
  assert.ok(!paired(a, summary(leg(85, 95, 113)), true).pass)
  assert.throws(() => summary(leg(96, 100).slice(1)), /Incomplete/)
})
