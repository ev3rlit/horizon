import { test } from 'node:test'
import assert from 'node:assert/strict'
import { residual, correlation } from './turf-pattern.mjs'

test('A repeated patch, a non-repeating slope and a flat field are distinguishable', () => {
  const width = 192,
    height = 144
  const data = new Uint8Array(width * height * 4)
  function draw(fn) {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const n = (x + y * width) * 4
        data.fill(fn(x, y), n, n + 3)
        data[n + 3] = 255
      }
    return residual({ width, height, data }, 7)
  }
  const stripe = draw(
    (x, y) => 90 + 35 * Math.cos((x * Math.PI) / 8) + 16 * Math.sin(((y + 3 * x) * Math.PI) / 8),
  )
  assert.ok(correlation(stripe, 16, 0) > 0.9)
  assert.ok(correlation(stripe, 8, 0) < -0.9)
  assert.ok(stripe.rms > 10)
  const slope = draw((x, y) => x + 0.375 * y)
  assert.ok(slope.rms < 1)
  const blank = draw(() => 0)
  assert.equal(blank.rms, 0)
  assert.equal(correlation(blank, 16, 0), null)
})
