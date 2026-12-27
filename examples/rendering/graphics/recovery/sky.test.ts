import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { sky, skyFrames } from './sky'

for (const compute of [true, false])
  test(
    'sky uses one unbroken view while weather and scale change separately, compute=' + compute,
    async () => {
      const d = createRecordingDevice({ compute })
      try {
        const scene = await sky(d)
        try {
          for (let i = 0; i < skyFrames; i++) {
            const { inner, output, reads, ran, cycles } = await scene.frame(i)
            assert.deepEqual(output, [320, 180])
            assert.deepEqual(inner, i < 30 ? [160, 90] : [189, 106])
            assert.equal(reads.length, 4)
            assert(reads.every((r) => r.valid && r.revision === reads[0].revision))
            assert.equal(cycles.reduce((v, c) => v + Number(c[2]), 0) <= 3, true)
            const expected = [
              'cloud.trace',
              'cloud.picture',
              'cloud.composite',
              'temporal.accumulate',
              'temporal.sharpen',
              'toneMapping',
              'present.show',
            ]
            assert.deepEqual(
              ran.filter((x) => expected.includes(x)),
              expected,
            )
            d.clear()
          }
        } finally {
          scene.close()
        }
        assert.deepEqual(d.live, [])
      } finally {
        d.dispose()
      }
    },
  )
