// Joint 02. Vary only the per-view budget or the three distant update rates of sunset.
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { atmosphere, cloudDome, cloudShadows } from '@everlight/rendering/features'
import { createRenderer } from '@everlight/rendering/host'
import { createDisplayGroup } from '@everlight/rendering/integration'
import sunset from '../../../../examples/rendering/sky/sunset.scene.ts'

const ids = ['atmosphere.sky', 'cloud.shadow', 'cloud.dome', 'lighting.environment']
for (const [fps, budget, rate] of [
  [60, 3, 8],
  [30, 5, 8],
  [30, 10, 8],
  [30, 5, 6],
  [30, 5, 4],
  [24, 6, 8],
  [24, 12, 8],
  [24, 6, 6],
  [24, 6, 4],
]) {
  const { world, camera, document, modules } = sunset
  const variants = [atmosphere({ rate }), cloudShadows({ rate }), cloudDome({ rate })]
  const features = document.features.map((f) => variants.find((v) => v.id === f.id) ?? f)
  assert.equal(features.filter((f, i) => f !== document.features[i]).length, 3)
  if (rate === 8) assert.deepEqual(features, document.features)
  const device = createRecordingDevice()
  const renderer = createRenderer({ device, modules })
  const group = createDisplayGroup()
  const stats = ids.map(() => ({ count: 0, cost: 0, reader: 0, gap: 0, last: 0 }))
  try {
    const view = await renderer.view({
      id: 'left',
      world,
      camera,
      document: { ...document, features },
      size: [320, 180],
      cycleBudget: budget,
    })
    for (let seq = 0; seq < 11 * fps; seq++) {
      const result = group.render({
        seq,
        time: seq / fps,
        delta: seq ? 1 / fps : 0,
        views: [view],
        cycleBudget: budget,
      })
      assert.equal(result.cycles.length, 0)
      const { cycles, warnings } = view.inspect().execution
      assert.deepEqual(warnings, [])
      const decisions = ids.map((id) => cycles.find((item) => item.id === id)!)
      assert.ok(decisions.reduce((sum, d) => sum + d.charged, 0) <= budget)
      for (const [i, d] of decisions.entries()) {
        const s = stats[i]
        if (seq >= fps) {
          s.cost += d.charged
          s.reader += Number(d.reason === 'reader')
          s.gap = Math.max(s.gap, seq - s.last)
          if (d.completed === seq) s.count++
        }
        if (d.completed === seq) s.last = seq
      }
      device.clear()
    }
    console.log(JSON.stringify({ fps, budget, rate, stats }))
  } finally {
    group.dispose()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
}
