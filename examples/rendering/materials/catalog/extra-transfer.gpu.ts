import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { unpack } from '../../../../packages/rendering/tools/images'
import { openSession } from '../../../../packages/rendering/tools/session'
import type { Captured } from '../../../../packages/rendering/tools/session.page'
import { rows, width } from './extra-transfer.scene'

const file = fileURLToPath(new URL('./extra-transfer.scene.ts', import.meta.url))
const grid = (x: number) => Math.floor(Math.max(0, Math.min(width - 1, x)) / 2) % 2
for (const backend of ['webgpu', 'webgl2'] as const)
  test(
    'All extra material states resolve per-channel exit offsets and illumination on ' + backend,
    async (t) => {
      const session = await openSession(file, { backend, frames: 2, retain: true })
      try {
        const { summary, base64 } = (await session.ask({
          ask: 'capture',
          id: 'transfer.resolved',
        })) as Captured
        assert.equal(summary.notFinite, 0)
        assert.deepEqual([summary.width, summary.height, summary.channels], [width, rows.length, 4])
        const { data } = unpack({ ...summary, base64 })
        let maximum = 0
        rows.forEach(({ id, state, channel, light }, y) => {
          for (let x = 0; x < width; x++)
            for (let c = 0; c < 3; c++) {
              const [dx, , w, r] = channel[c],
                p = x + dx
              const expected = light[c] + w * (grid(p) * 0.75 + (grid(p + r) + grid(p - r)) * 0.125)
              const observed = data[(y * width + x) * 4 + c]
              const error = Math.abs(expected - observed)
              maximum = Math.max(maximum, error)
              assert.ok(error < 0.002, JSON.stringify({ id, state, x, y, c, expected, observed }))
            }
        })
        t.diagnostic(
          JSON.stringify({ backend, states: rows.length, channels: width * rows.length * 3, maximum }),
        )
      } finally {
        await session.close()
      }
    },
  )
