// Compare the canvases captured by hosts.mjs. All values are final display RGB, not irradiance.
import { PNG } from 'pngjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const { views } = JSON.parse(
  readFileSync(new URL('../../../../offline-path-tracing/fixtures/02/native.json', import.meta.url)),
)
const dir = process.argv[2]
for (const [
  index,
  {
    size: [w, h],
    roi,
  },
] of views.entries()) {
  function image(host, api, k) {
    const stem = join(dir, [host, api, index].join('-'))
    const b = readFileSync(stem + '-' + k + '.png')
    const receipt = JSON.parse(readFileSync(stem + '.json')).rows.find((s) => s.step === k)
    assert.equal(createHash('sha256').update(b).digest('hex'), receipt.sha256)
    const { width, height, data } = PNG.sync.read(b)
    assert.deepEqual([width, height], [w, h])
    return data
  }
  function delta(a, b, [x, y, width, height] = [0, 0, w, h]) {
    let peak = 0,
      changed = 0,
      total = 0,
      n = 0
    for (let j = y; j < y + height; j++)
      for (let i = x; i < x + width; i++) {
        const p = (j * w + i) * 4
        let d = 0
        for (let c = 0; c < 3; c++) d += Math.abs(a[p + c] - b[p + c])
        total += d
        peak = Math.max(peak, d)
        if (d > 12) changed++
        n++
      }
    return { n, peak, changed, total }
  }
  for (const k of ['open', 'edit', 'undo']) {
    const base = image('scan', 'webgpu', k)
    const other = image('scan', 'webgl2', k)
    const agreement = delta(base, other)
    assert.equal(delta(base, image('editor', 'webgpu', k)).total, 0)
    assert.equal(delta(other, image('editor', 'webgl2', k)).total, 0)
    const ref = image('scan', 'webgpu', 'open')
    const areas = Object.fromEntries(
      Object.entries(roi).map(([name, rect]) => [name, delta(base, ref, rect)]),
    )
    console.log(JSON.stringify({ index, k, agreement, areas }))
  }
}
