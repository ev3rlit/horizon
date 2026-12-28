// Compare actual canvases per host and API. Skip only the revision overlay.
// TAA is temporal: report differences, don't infer equal shapes from pixels.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const [before, after] = process.argv.slice(2)
function canvas(root: string, name: string, key: string) {
  const report = JSON.parse(readFileSync(join(root, name, 'report.json'), 'utf8'))
  const bytes = readFileSync(join(root, name, key + '.png'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), report[key].sha256)
  const png = PNG.sync.read(bytes)
  const { width, height, canvas } = report.fixture
  const top = key === 'preview' || key === 'detail' ? 0 : canvas.y
  assert.equal(canvas.x, 0)
  assert.ok(png.width >= width && png.height >= height + top)
  return { ...png, top, dim: [width, height], revision: report.revision }
}
console.log('reference,build,host,api,frame,pixels,rgb_mae,p99_channel_delta,max_channel_delta')
for (const host of ['example', 'editor'])
  for (const api of ['webgl2', 'webgpu']) {
    for (const key of ['preview', 'detail', 'extended', 'restored']) {
      const a = canvas(before, host + '-' + api, key),
        b = canvas(after, host + '-' + api, key)
      assert.deepEqual(a.dim, b.dim)
      const [width, height] = a.dim
      const histogram = new Uint32Array(256)
      let sum = 0,
        count = 0,
        max = 0
      for (let y = 0; y < height; y++)
        for (let x = y < 8 ? 144 : 0; x < width; x++) {
          const i = ((y + a.top) * a.width + x) * 4
          const j = ((y + b.top) * b.width + x) * 4
          for (let c = 0; c < 3; c++) {
            const diff = Math.abs(a.data[i + c] - b.data[j + c])
            sum += diff
            histogram[diff]++
            max = Math.max(max, diff)
            count++
          }
        }
      let n = 0
      const p99 = histogram.findIndex((v) => (n += v) >= count * 0.99)
      console.log(
        [a.revision, b.revision, host, api, key, count / 3, (sum / count).toFixed(4), p99, max].join(
          ',',
        ),
      )
    }
  }
