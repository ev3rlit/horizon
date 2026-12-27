import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { approach, floorZ, floorFrames, floorModes } from './approach'

test('the forward and reversing eye paths coincide, with independent stops', () => {
  for (let i = 0; i < 32; i++) assert.equal(floorZ(72 + i), floorZ(150 - i))
  assert.deepEqual([0, 71, 103, 119, 151, 167].map(floorZ), [-52, -52, -76, -76, -52, -52])
})
for (const compute of [true, false])
  test('floor on approach and braking, compute=' + compute, async () => {
    const d = createRecordingDevice({ compute })
    try {
      for (const mode of floorModes) {
        const v = await approach(d, mode)
        try {
          for (let i = 0; i < floorFrames; i++) {
            const r = await v.frame(i)
            assert.deepEqual(r.output, [320, 180])
            assert.deepEqual(r.inner, mode === 'full' ? [320, 180] : [214, 120])
            assert(r.reads.length === 4 && r.reads.every((t) => t.valid))
            assert.deepEqual(r.captures, {})
            assert.equal(r.rgb, '')
            d.clear()
          }
        } finally {
          v.close()
        }
        assert.equal(d.live.length, 0)
      }
    } finally {
      d.dispose()
    }
  })
