import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shoreline, shoreSide } from './shore'

test('the bay uses the topmost geometry, the actual land and the low sun, without repeating at map edges', () => {
  const map = shoreline(
    { height: (x, z) => (x === -123 && z === 53 ? 9 : -3) },
    {
      vertices: new Float32Array([
        -4, 7, -4, 1, 4, 7, -4, 1, 0, 7, 4, 1, -4, 3, -4, 4, 4, 3, -4, 4, 0, 3, 4, 4, 504, 21, 1, 6, 535,
        21, 1, 6, 511, 21, 12, 6,
      ]),
      mesh: new Uint32Array([0, 1, 2, 3, 5, 4, 6, 7, 8]),
    },
  )
  const sample = (x: number, z: number) => {
    const base = 4 * ((z + shoreSide / 2) * shoreSide + x + shoreSide / 2)
    return Array.from(map.subarray(base, base + 4))
  }
  assert.deepEqual(sample(0, 0), [14, 0, 224, 255])
  assert.deepEqual(sample(-123, 53), [18, 0, 255, 255])
  assert.equal(sample(-125, 53)[1], 16)
  assert.ok(sample(-4, -12)[2] > 0)
  assert.equal(sample(4, 12)[2], 0)
  assert.equal(sample(511, 4)[0], 42)
  assert.deepEqual(sample(-512, 4), [0, 255, 0, 255])
})
