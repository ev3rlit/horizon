import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { lanes, paths, turn, turnFrames } from './turn'

test('the four objects come to rest at their original positions', () => {
  assert.deepEqual(lanes(119).instances, lanes(239).instances)
  assert.notDeepEqual(lanes(119).instances, lanes(149).instances)
  assert.deepEqual(lanes(149).instances, lanes(209).instances)
})
for (const compute of [true, false])
  test('reversing motion exercises both axes, compute=' + compute, async () => {
    const d = createRecordingDevice({ compute })
    try {
      for (const mode of paths) {
        const view = await turn(d, mode)
        try {
          for (let i = 0; i < turnFrames; i++) {
            const r = await view.frame(i)
            assert.deepEqual(r.inner, mode.startsWith('up') ? [214, 120] : [320, 180])
            assert.deepEqual(r.output, [320, 180])
            assert.deepEqual(r.captures, {})
            d.clear()
          }
        } finally {
          view.close()
        }
        assert.equal(d.live.length, 0)
      }
    } finally {
      d.dispose()
    }
  })
