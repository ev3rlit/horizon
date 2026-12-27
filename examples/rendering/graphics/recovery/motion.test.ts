import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { motion, modes, lengthOf, testSize } from './motion'

for (const compute of [false, true])
  test('Motion, scale switches, stops and history probe on compute=' + compute, async () => {
    const d = createRecordingDevice({ compute })
    try {
      for (const mode of modes) {
        const scene = await motion(d, mode)
        try {
          const levels = new Set<number>()
          for (let i = 0; i < lengthOf(mode); i++) {
            const r = await scene.frame(i)
            assert.deepEqual(r.output, testSize(mode))
            assert.ok(r.bytes > 0 && r.bytes < 32 * 1024 * 1024)
            assert.ok(d.commands.length < 500)
            assert.equal(r.blur, ['shutter', 'pressure', 'headroom'].includes(mode))
            if ('ticket' in r && r.ticket) {
              assert.equal(r.ticket.seq, i)
              assert.equal(r.ticket.cut, i === 0 || i === 18)
              assert.deepEqual(
                d.commands.flatMap((v) => (v.kind === 'begin' ? [v.frame] : [])),
                [r.ticket.submission],
              )
              if (i === 8) assert.equal(r.duplicate?.reason, 'stale')
              if (i === 40) assert.equal(r.delayed?.reason, 'stale')
              levels.add(r.ticket.level)
            }
            d.clear()
          }
          if (levels.size)
            assert.deepEqual([...levels], mode === 'pressure' ? [0, 1, 2, 3] : [3, 2, 1, 0])
        } finally {
          scene.close()
        }
        assert.deepEqual(d.live, [])
      }
    } finally {
      d.dispose()
    }
  })
