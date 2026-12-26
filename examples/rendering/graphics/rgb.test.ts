import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareRgb } from './rgb'
test('colour comparisons keep both signs and the last still frame at the start of motion', () => {
  const cmp = compareRgb(2, 1)
  const a = new Uint8Array([0, 0, 0, 0, 0, 255])
  const b = new Uint8Array([0, 0, 0, 0, 0, 0])
  for (let seq = 60; seq < 300; seq++) {
    cmp.frame(
      { seq, edges: [[1, 'post', 0.02]], still: [0], reveals: [[1, 'post', 1]] },
      seq === 119 ? [b, a] : seq === 120 ? [a, b] : null,
    )
  }
  const v = cmp.finish()
  assert.equal(v.absolute.n, 240 * 6)
  assert.equal(v.still.max, 255)
  assert.equal(v.travel.max, 510)
  assert.equal(v.travel.mean, (510 + 255) / (120 * 6))
  assert.deepEqual(v.travel.worst, { seq: 120, x: 1, y: 0, channel: 'b' })
  assert.equal(v.plane.max, 0)
  assert.equal(v.reveals.max, 255)
  assert.equal(v.pass, false)
})
