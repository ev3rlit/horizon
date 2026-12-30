// Submit actual one-frame ranges through the same sequence exporter as the movies.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { exportScan } from '../../../../examples/rendering/spatial-scan/offline-export.ts'
import { names, read, digest, production } from './metrics.mjs'
const [root, dest] = process.argv.slice(2)
const results = []
for (const view of names.slice(0, 2)) {
  const [w, h] = read('shots').views[names.indexOf(view)].size
  for (const [label, n, offsets] of [
    ['opening', 0, [1, 3]],
    ['ordinary', 184, [-3, -1, 1, 3]],
    ['cut', 184, [1, 3]],
  ]) {
    const options = {
      view,
      mode: 'sequence',
      destination: join(root, label),
      native: true,
      review: true,
      start: n,
      frames: 1,
      samples: 4,
      spp: production.sequenceSPP,
      seed: 1306,
      cuts: label === 'cut' ? [n] : [],
    }
    const job = await exportScan(options)
    assert.equal(job.paths, w * h * offsets.length * options.spp)
    assert.equal(job.written, 1)
    assert.equal(job.reused, 0)
    const path = join(dirname(job.manifest), 'frames', String(n).padStart(4, '0'))
    const readPart = (ext) => readFileSync(path + ext)
    const receipt = JSON.parse(readPart('.json'))
    const { data, hash } = JSON.parse(readPart('.linear.json'))
    const expected = offsets.map((dt) => ({ time: (16 * n + dt) / 384, weight: 1 / offsets.length }))
    assert.deepEqual(data.samples, expected)
    assert.equal(data.pcmCalls, 1)
    assert.equal(receipt.start, 2000 * n)
    assert.equal(receipt.png, digest(readPart('.png')))
    assert.equal(receipt.pcm, digest(new Int16Array(4000)))
    assert.equal(data.frame, n)
    assert.equal(data.maxPassError, job.maxPassError)
    assert(data.maxPassError <= 1e-12)
    const result = { view, label, size: [w, h], paths: job.paths, receipt, data, hash }
    results.push(result)
    writeFileSync(dest, JSON.stringify(results, null, 2) + '\n')
    console.log(view, label, job.paths, data.maxPassError, data.maxRoundingError)
  }
}
