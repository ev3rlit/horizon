import test from 'node:test'
import assert from 'node:assert/strict'
import { comparePixels } from './picture-diff'
test('Ranks count pixels once across RGB, exclude alpha, and identify the first worst coordinate', () => {
  const a = new Uint8Array(4 * 20),
    b = a.slice()
  a[0] = 255
  b[0] = 255
  a[3] = 255
  b[6] = 4
  b[43] = 255
  b[41] = 200
  assert.deepEqual(comparePixels(a, b, 5), {
    width: 5,
    height: 4,
    pixels: 20,
    clippedA: 1,
    clippedB: 1,
    mean: 204 / 20,
    p50: 0,
    p95: 4,
    p99: 200,
    max: 200,
    x: 0,
    y: 2,
  })
  assert.throws(() => comparePixels(a, b.slice(4), 5))
})
