import test from 'node:test'
import assert from 'node:assert/strict'
import { variation } from './sky-residual.mjs'

test('a constant field with one resize jump has no exterior edge or later flicker in the ROI', () => {
  const initial = Buffer.alloc(320 * 180 * 3)
  const after = Buffer.alloc(initial.length, 230)
  for (let y = 3; y < 45; y++)
    for (let x = 95; x < 225; x++) {
      const i = 3 * (x + y * 320)
      after[i] = 4
      after[i + 1] = 8
      after[i + 2] = 12
    }
  const frames = [initial, ...Array(18).fill(after)]
  const { spatial, temporal, resize } = variation(frames)
  assert.deepEqual([spatial.n, spatial.max], [193464, 0])
  assert.deepEqual([temporal.n, temporal.max], [92820, 0])
  assert.deepEqual([resize.n, resize.overSix, resize.mean], [5460, 5460, 8])
  assert.throws(() => variation(frames.slice(1)))
})

test('a single interior exposure counts four edges and two temporal changes', () => {
  const frames = Array.from({ length: 19 }, () => Buffer.alloc(320 * 180 * 3))
  const i = 3 * (18 * 320 + 210)
  frames[13].fill(50, i, i + 3)
  const { spatial, resize, temporal, transient, peak } = variation(frames)
  assert.equal(transient.overSix, 1)
  assert.deepEqual(peak, { gap: 50, seq: 42, x: 210, y: 18, before: 0, center: 50, after: 0 })
  assert.deepEqual([spatial.overSix, resize.overSix, temporal.overSix], [4, 0, 2])
})
