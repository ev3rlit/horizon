import test from 'node:test'
import assert from 'node:assert/strict'
import { prominence } from '../scripts/relief-prominence.mjs'

test('Independent relief check pairs summits with their merge saddle and ignores extra plateau samples', () => {
  const side = 11
  const h = new Float32Array(side * side)
  h.set([0, 1, 42, 42, 20, 20, 32, 13, 31, 1, 0], side * 5)
  assert.deepEqual(prominence(side, h), [18, 12])
  assert.deepEqual(
    prominence(
      side,
      h.map((v) => v - 70),
    ),
    [18, 12],
  )
  assert.deepEqual(prominence(side, h.slice().reverse()), [18, 12])
  h.set([31, 31, 31], 5 * side + 8)
  assert.deepEqual(prominence(side, h), [12])
  h.fill(4)
  assert.deepEqual(prominence(side, h), [])
  h[41] = NaN
  assert.throws(() => prominence(side, h), RangeError)
  assert.throws(() => prominence(3, new Float32Array(8)), RangeError)
})

test('An outlet on the merge plateau is independent of scan direction', () => {
  const n = 7
  const h = new Float32Array(n * n).fill(12)
  h[3 * n + 1] = 34
  h[3 * n + 5] = 70
  assert.deepEqual(prominence(n, h), [22])
  assert.deepEqual(prominence(n, h.slice().reverse()), [22])
  // Now the lower hill is already open before it reaches the saddle.
  h[3 * n] = 13
  assert.deepEqual(prominence(n, h), [])
  assert.deepEqual(prominence(n, h.slice().reverse()), [])
})
