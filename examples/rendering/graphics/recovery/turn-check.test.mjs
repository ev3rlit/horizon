import assert from 'node:assert/strict'
import test from 'node:test'
import { footprint } from './turn-check.mjs'

test('the four corners surrounding a jittered centre must all see background', () => {
  for (const up of [false, true]) {
    const width = up ? 214 : 320,
      height = up ? 120 : 180
    const depth = new Float32Array(width * height).fill(0.005)
    const x = 190,
      y = 75,
      seq = 1
    const u = ((x + 0.5) * width) / 320 - 0.25 - 0.5
    const v = ((y + 0.5) * height) / 180 + 1 / 6 - 0.5
    assert.equal(footprint(depth, seq, x, y, up), true)
    for (const a of [Math.floor(u), Math.ceil(u)])
      for (const b of [Math.floor(v), Math.ceil(v)]) {
        depth[a + width * b] = 0.01
        assert.equal(footprint(depth, seq, x, y, up), false)
        depth[a + width * b] = 0.005
      }
  }
})
test('an exactly aligned column excludes the opposite neighbour', () => {
  const d = new Float32Array(320 * 180).fill(0.005)
  d[50 * 320 + 80] = 0.01
  assert.equal(footprint(d, 0, 81, 50, false), true)
  assert.equal(footprint(d, 0, 80, 50, false), false)
})
