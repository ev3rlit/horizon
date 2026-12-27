import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summary, paired, controlEvidence } from './pairs'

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

test('new order controls retain intervals, rejected queries and the actual light history', () => {
  const history = { seq: 120, cycles: [[119, 118, 1] as const], light: [0, 1, 0.2, 5], cascades: 1 }
  const frame = {
    ...history,
    timing: {
      gpu: 1,
      missing: null,
      submissions: [121],
      upload: 0,
      passes: [{ label: 'present', begin: 0, end: 1, milliseconds: 1 }],
    },
  }
  const record = controlEvidence(frame, history)
  assert.deepEqual(JSON.parse(JSON.stringify(record)), {
    timing: frame.timing,
    cycles: history.cycles,
    light: history.light,
    cascades: 1,
  })
  const rejected = {
    gpu: null,
    missing: 'range' as const,
    rawQueryMs: 42,
    submissions: [121],
    upload: 0,
    passes: [],
  }
  assert.deepEqual(controlEvidence({ ...frame, timing: rejected }, history).timing, rejected)
  assert.throws(() => controlEvidence({ ...frame, timing: null }, history), /Missing/)
  assert.throws(() => controlEvidence(frame, { ...history, seq: 119 }), /history/)
  assert.throws(() => controlEvidence(frame, { ...history, light: [0, 1, 0.7, 5] }), /history/)
})
