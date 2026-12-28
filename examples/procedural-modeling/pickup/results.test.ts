import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateRound, percentile, summary, type Round } from './results'
import { defaults } from './parameters'

function trace(): Round {
  const inputs = Array.from({ length: 31 }, (_, i) => ({
    at: i * 40 + 1,
    value: 1580 + i * 10,
    trusted: true,
  }))
  const up = 1300,
    target = 1880
  const display = [...inputs, { at: up, value: target }].map(({ at, value }, i) => ({
    input: { at, values: { ...defaults, bedLength: value }, preview: at !== up },
    frame: i,
    revision: i + 1,
    started: at + 2,
    built: at + 9,
    done: at + 21,
    seen: at + 29,
    meshes: 20,
    handles: 151,
    bytes: 262144,
  }))
  return { inputs, up, target, display }
}
test('p95 uses nearest rank, counts unique visible shapes and includes coalesced inputs', () => {
  assert.equal(percentile(Array.from({ length: 30 }, (_, k) => k + 1)), 29)
  const r = trace()
  assert.ok(summary([trace(), r, trace()]).verified)
  assert.equal(evaluateRound(r).firstSecond, 25)
  r.display.splice(3, 6)
  const result = evaluateRound(r)
  assert.equal(result.p95, 29)
  assert.ok(result.allP95 > 100)
  assert.equal(summary([r, trace(), trace()]).verified, false)
})
test('wrong release, broken chronology and retained objects invalidate a run', () => {
  const a = trace()
  a.target = 1770
  assert.throws(() => evaluateRound(a), /final/)
  const b = trace()
  b.display[1].revision = 0
  assert.throws(() => evaluateRound(b), /monotonic/)
  const c = trace()
  c.display.at(-1)!.handles++
  assert.equal(summary([trace(), trace(), c]).stable, false)
})
