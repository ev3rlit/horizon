// Losslessly retain all native raster masks without committing full PNGs.
// Per view, row major, one byte per pixel. The low nibble is WebGPU, the
// high nibble is WebGL2, indexed in the key order of coverage.json.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const dir = process.argv[2] ?? 'artifacts/wilderness'
const { layers, reports } = JSON.parse(readFileSync(join(dir, 'coverage.json')))
const countViews = reports[0].views.length
assert.ok([8, 9].includes(countViews) && reports.length === 4)
for (const { views } of reports)
  assert.deepEqual(
    views.map((v) => v.id),
    Array.from({ length: countViews }, (_, i) => i + 1),
  )
const colors = Object.values(layers)
assert.ok(colors.length <= 16)
const lookup = new Map(colors.map((rgb, id) => [rgb, id]))

for (const h of [1080, 2160]) {
  const w = (h * 16) / 9,
    count = w * h
  const masks = Buffer.alloc(countViews * count)
  let changed = 0
  for (let view = 1; view <= countViews; view++) {
    const base = (view - 1) * count
    for (const [api, shift] of [
      ['webgpu', 0],
      ['webgl2', 4],
    ]) {
      const path = join(dir, 'layers-' + api + '-' + h + '-' + view + '.png')
      const { width, height, data } = PNG.sync.read(readFileSync(path))
      assert.deepEqual([width, height], [w, h])
      for (let i = 0; i < count; i++) {
        const j = i * 4
        const rgb = data[j] * 65536 + data[j + 1] * 256 + data[j + 2]
        const id = lookup.get(rgb)
        if (id === undefined) throw Error('Unknown label in ' + path + ' at ' + i)
        if (shift && id !== masks[base + i]) changed++
        masks[base + i] |= id << shift
      }
    }
  }
  const zip = gzipSync(masks)
  writeFileSync(join(dir, 'masks-' + h + '.bin.gz'), zip)
  console.log(w + '×' + h, masks.length, 'pairs,', changed, 'different,', zip.length, 'compressed bytes')
}
