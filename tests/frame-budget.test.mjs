// Synthetic intervals exercise accounting only. No local GPU results
// are inferred here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { intervalSummary, walkBudget } from '../scripts/frame-budget.mjs'
test('A contiguous miss is measured in submitted frames, with an inclusive budget', () => {
  const input = [10, 33.3, 40, 45, 33.3, 91, 67, 52, 20, 43]
  assert.deepEqual(intervalSummary(input), { p95: 91, p99: 91, missed: 6, longest: 3, first: 5 })
  assert.deepEqual(intervalSummary([33.3]), { p95: 33.3, p99: 33.3, missed: 0, longest: 0, first: null })
  assert.throws(() => intervalSummary([]))
  assert.throws(() => intervalSummary([NaN]))
})
test('Only the three complete scales at a known non-fallback device qualify for advice', () => {
  const report = {
    system: { emulated: false },
    device: { name: 'unit-test-device', software: false, fallback: false },
    options: { width: 1920, height: 800, first: 0, frames: 817, stride: 1, ids: ['fixture'] },
    results: ['native', 'base', 'draft'].map((variant, i) => {
      const s = [1, 0.75, 0.5][i]
      const intervals = Array(817).fill(30)
      intervals.fill(37, 0, [41, 40, 0][i])
      return {
        variant,
        width: s * 1920,
        height: s * 800,
        render: { bloom: 0 },
        id: 'fixture',
        intervals,
      }
    }),
  }
  const msg = () => walkBudget(report).join('\n')
  assert.match(msg(), /75%입니다/)
  assert.doesNotMatch(msg(), /100%입니다/)
  report.results.push({ ...report.results[1], intervals: Array(817).fill(46) })
  assert.match(msg(), /50%입니다/)
  report.results.pop()
  for (const key of ['software', 'fallback']) {
    report.device[key] = true
    assert.doesNotMatch(msg(), /75%입니다/)
    report.device[key] = false
  }
  report.system.emulated = true
  assert.doesNotMatch(msg(), /75%입니다/)
  report.system.emulated = false
  report.options.stride = 34
  assert.equal(msg(), '')
  report.options.stride = 1
  report.results.pop()
  assert.doesNotMatch(msg(), /75%입니다/)
  report.results.at(-1).intervals.pop()
  assert.throws(msg)
})
