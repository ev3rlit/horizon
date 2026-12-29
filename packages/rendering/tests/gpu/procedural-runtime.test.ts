import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { bakeMaterial, evaluateMaterialOptics, restoreMaterial } from '../../src/features/material'
import { unpack } from '../../tools/images'
import { openSession } from '../../tools/session'
import type { Captured } from '../../tools/session.page'
import { child, coupon, grid, layers } from './procedural-runtime.scene'

const file = fileURLToPath(new URL('./procedural-runtime.scene.ts', import.meta.url))
for (const backend of ['webgpu', 'webgl2'] as const)
  test('Virtual page restoration, raster branches and layered optics on ' + backend, async (t) => {
    const session = await openSession(file, { backend, frames: 3, retain: true })
    try {
      async function pixels(id: string) {
        const { summary, base64 } = (await session.ask({ ask: 'capture', id })) as Captured
        assert.equal(summary.notFinite, 0)
        assert.deepEqual([summary.width, summary.height, summary.channels], [16, 16, 4])
        return unpack({ ...summary, base64 }).data
      }
      const material = await pixels('scene.resolved')
      const frame = await pixels('coupon.frame')
      const energy = await pixels('coupon.energy')
      const cpu = bakeMaterial(coupon, grid)
      let channels = 0,
        normal = 0,
        height = 0,
        optics = 0
      for (let i = 0; i < 256; i++) {
        const x = i % 16,
          y = Math.floor(i / 16),
          j = i * 4
        const expected = restoreMaterial(cpu, i, x < 8 ? 1 : -1)
        // Upload A, then a sibling B, then one incremental edit of B. The pixel of
        // A must return to zero and both edited cells of the child must survive.
        assert.equal(material[j + 3], child.data[i], 'branch cell ' + i)
        channels = Math.max(
          channels,
          Math.abs(material[j] - expected.roughness),
          Math.abs(material[j + 1] - expected.metallic),
          Math.abs(material[j + 2] - expected.color[0]),
        )
        height = Math.max(height, Math.abs(frame[j + 3] - expected.heightM))
        for (let c = 0; c < 3; c++)
          normal = Math.max(normal, Math.abs(frame[j + c] - expected.normal[c]))
        const sample = evaluateMaterialOptics(layers, {
          cosine: (x + 0.5) / 16,
          azimuth: (y + 0.5) / 8,
          wavelengthNm: 400 + x * 15,
          albedo: 0.25,
        })
        const fractions = [sample.reflected, sample.transmitted, sample.scattered, sample.absorbed]
        for (let c = 0; c < 4; c++) optics = Math.max(optics, Math.abs(energy[j + c] - fractions[c]))
      }
      t.diagnostic(JSON.stringify({ channels, normal, height, optics }))
      assert.ok(channels < 0.002 && normal < 0.002 && height < 0.0001 && optics < 0.003)
    } finally {
      await session.close()
    }
  })
