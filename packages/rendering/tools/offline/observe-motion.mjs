// Verify the complete moving timeline independently of the fixed-view benchmark.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { digest, read, names, stats } from './metrics.mjs'
import { structureCamera } from '../../../../examples/rendering/spatial-scan/structure.ts'
import { desertCamera } from '../../../../examples/rendering/spatial-scan/desert.ts'
const [dir, dest] = process.argv.slice(2)
const { views, clip } = read('shots')
const motion = []
for (const [i, name] of names.slice(0, 2).entries()) {
  const [w, h] = views[i].size
  for (const api of ['webgpu', 'webgl2']) {
    const stem = join(dir, api + '.' + name + '.motion.1')
    const record = JSON.parse(readFileSync(stem + '.json', 'utf8'))
    assert(!record.failure && !record.errors.length && record.elapsedMs < 90000)
    assert.deepEqual(record.frame.size, [w, h])
    const { samples, frames } = record.motion
    assert.equal(frames.length, clip.count)
    let peak = 0
    for (const [n, f] of frames.entries()) {
      const t = n / clip.fps
      const expected = [structureCamera, desertCamera][i](
        w / h,
        0,
        0,
        1,
        Math.sin((Math.PI * t) / clip.periodSeconds),
      )
      assert.equal(f.n, n)
      assert.equal(f.time, t)
      peak = Math.max(peak, Math.hypot(...f.position.map((x, k) => x - expected.position[k])))
    }
    assert(peak <= 1e-10)
    assert.deepEqual(
      samples.map((x) => x.n),
      [0, 52, 117, 144, 151, 184, 216, 287],
    )
    assert.equal(new Set(samples.map((x) => x.sha256)).size, samples.length)
    for (const x of samples) {
      const data = readFileSync(stem + '.n' + x.n + '.png')
      assert.equal(digest(data), x.sha256)
      assert(x.max - x.min > 0.01 && x.mean > 0 && x.mean < 1)
      assert.equal(data.readUInt32BE(16), w)
      assert.equal(data.readUInt32BE(20), h)
    }
    motion.push({ ...record, cameraErrorM: peak, ms: stats(frames.map((f) => f.elapsedMs)) })
    console.log(api, name, frames.length, record.chrome, peak)
  }
}
writeFileSync(dest, JSON.stringify(motion, null, 2) + '\n')
