// Reopen the frame declarations in random access order. No production receipts or film data are read.
// This is a consistency test of the exporter, not an independent light transport reference.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { dataOf } from '../../src/offline/frame.ts'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { read, production } from './metrics.mjs'

const { still, clip, views } = read('shots')
const folder = process.argv[2]
for (const [i, name] of ['structure', 'desert'].entries()) {
  const scenes = Array(clip.count)
  const engine = nativeExecutor({ workers: 8 })
  const policy = scanPolicy(production.sequenceSPP, still.seed)
  let source, build, surface
  try {
    // 149 is coprime to 288. Every frame is visited once, with non-adjacent calls.
    for (let k = 0; k < clip.count; k++) {
      const n = (149 * k) % clip.count
      assert(!scenes[n])
      const frame = scanFrame(i, { frame: n, shutter: 0 })
      const { scene } = dataOf(frame)
      source ??= frame.sourceKey
      assert.equal(frame.sourceKey, source)
      assert.equal(frame.time, n / clip.fps)
      assert.deepEqual(frame.size, views[i].size)
      const plan = engine.prepare(frame, policy)
      try {
        build ??= plan.report.build
        surface ??= plan.report.cut.signature
        assert.equal(plan.report.build, build)
        assert.equal(plan.report.cut.signature, surface)
        scenes[n] = {
          n,
          time: frame.time,
          position: scene.camera.position,
          view: frame.viewKey,
          key: plan.key,
        }
      } finally {
        plan.release()
      }
      if (k % 48 === 0) console.log(name, k, n)
    }
  } finally {
    engine.close()
  }
  for (const field of ['view', 'key'])
    assert.equal(new Set(scenes.map((s) => s[field])).size, clip.count)
  writeFileSync(
    join(folder, 'clip-' + name + '.json'),
    JSON.stringify({ source, build, surface, scenes }) + '\n',
  )
}
