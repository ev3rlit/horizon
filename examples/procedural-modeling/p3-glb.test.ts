import assert from 'node:assert/strict'
import test from 'node:test'
import { exportedTrial, verifyGlb } from './p3-glb.js'

for (const asset of ['B04', 'B05'] as const)
  for (const revision of [0, 3] as const)
    test('P3-E: GLB bytes reloaded for ' + asset + ' revision ' + revision, async () => {
      const source = exportedTrial(asset, revision)
      const { bytes, report } = source.file
      const observed = await verifyGlb(source, bytes, report)
      assert.equal(observed.placements, asset === 'B04' ? 1024 : 5)
      assert.ok(observed.triangles > 0)
      assert.ok(report.losses.some((loss) => loss.item === 'selection'))
      assert.equal(
        report.losses.some((loss) => loss.item === 'collision'),
        asset === 'B05',
      )
      assert.ok(report.mapping.every((entry) => entry.placement.length > 0))
      if (asset === 'B05' && revision === 3) {
        const copy = bytes.slice()
        const field = new TextEncoder().encode('"metallicFactor":0.38')
        const index = Buffer.from(copy).indexOf(field)
        assert.ok(index > 0)
        copy[index + field.length - 1] = '7'.charCodeAt(0)
        await assert.rejects(() => verifyGlb(source, copy, report), /material/)
      }
    })
