import assert from 'node:assert/strict'
import test from 'node:test'
import { acceptFloor, geometry, sampleAt } from './approach-check.mjs'

test('both jitter axes map onto the revealed flat set with a one-texel margin', () => {
  const phase = sampleAt(0, 0, 0, true)
  assert.equal(phase.k, 3 * 38 + 2)
  assert(Math.abs(phase.b - 1 / 3) < 1e-10)
  const depth = Float32Array.from({ length: 38 * 20 }, (_, i) => {
    const y = 83 + Math.floor(i / 38) + 0.5 + 1 / 6
    return (0.04 * (y - 60)) / (60 * Math.sqrt(3) * 1.35)
  })
  assert(geometry(depth, 214, 120, 0, true) < 1e-5)
  assert.throws(() => geometry(depth, 214, 120, 0, false))
  depth[33] = 0.00001
  assert.throws(() => geometry(depth, 214, 120, 0, true))
  for (let seq = 48; seq < 168; seq++)
    for (const [x, y] of [
      [0, 0],
      [47, 0],
      [0, 19],
      [47, 19],
    ]) {
      const k = sampleAt(x, y, seq, true).k
      assert(k >= 39 && k + 39 < 38 * 20)
    }
})

test('an improvement in one direction cannot mask a reversal or display regression', () => {
  const pair = () => ({ resolved: { mean: 3, p95: 10 }, treatment: { mean: 2, p95: 9 } })
  const result = { phases: { advance: pair(), reverse: pair(), moving: pair() } }
  const rgb = { absolute: { p99: 1 }, still: { mean: 0.25, p99: 1 }, travel: { mean: 0, p99: 0 } }
  assert(acceptFloor(result, rgb).pass)
  result.phases.reverse.treatment.mean = 3.01
  assert(!acceptFloor(result, rgb).pass)
  result.phases.reverse = pair()
  rgb.travel.p99 = 2
  assert(!acceptFloor(result, rgb).pass)
  rgb.travel.p99 = 1
  result.phases.moving.treatment.p95 = 9.001
  assert(!acceptFloor(result, rgb).pass)
})
