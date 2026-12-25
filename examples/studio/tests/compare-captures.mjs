// Compare two completed test:capture runs. This is a diagnostic across
// render paths, separate from the stricter same-device regression test.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const [first, second] = process.argv.slice(2)
assert.ok(first && second, '두 test:capture 결과 폴더가 필요합니다. WebGL 2, WebGPU 순서입니다.')
const folder = process.env.OUT ?? 'artifacts/capture-comparison'
const paths = [first, second]
const [a, b] = await Promise.all(
  paths.map(async (dir) => JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'))),
)
assert.equal(a.device.api, 'WebGL 2')
assert.equal(b.device.api, 'WebGPU')
assert.equal(a.device.reversedDepth, b.device.reversedDepth)
assert.equal(a.device.samples, b.device.samples)
const ids = (r) => r.shots.map(({ id, index }) => [id, index])
assert.deepEqual(ids(a), ids(b))
const selected = process.argv.slice(4)
const shots = a.shots.filter(({ id }) => !selected.length || selected.includes(id))
assert.ok(shots.length && (!selected.length || selected.length === shots.length))
const tile = 216,
  gap = 4,
  gain = 4
const strip = new PNG({ width: tile * 3 + gap * 2, height: (tile + gap) * shots.length - gap })
strip.data.fill(0)
for (let i = 3; i < strip.data.length; i += 4) strip.data[i] = 255
const report = []
for (const [k, { id, index }] of shots.entries()) {
  assert.match(id, /^[a-z0-9-]+$/)
  const files = await Promise.all(paths.map((dir) => readFile(join(dir, id + '.png'))))
  const { width, height, mean, p99, max } = measureRGB(...files)
  assert.deepEqual([width, height], [2592, 1080])
  const [gl, gpu] = files.map((bytes) => PNG.sync.read(bytes).data)
  const cols = width / tile,
    rows = height / tile
  // Sum all three unsigned channel differences. No subsampling or crops
  // before thresholding. Ties are broken in raster order.
  const bins = new Uint32Array(cols * rows)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pos = (y * width + x) * 4
      const block = Math.floor(y / tile) * cols + Math.floor(x / tile)
      for (let c = pos; c < pos + 3; c++) bins[block] += Math.abs(gl[c] - gpu[c])
    }
  assert.ok(Math.abs(bins.reduce((s, v) => s + v, 0) / (width * height * 3) - mean) < 1e-9)
  const best = bins.indexOf(Math.max(...bins))
  const left = (best % cols) * tile,
    top = Math.floor(best / cols) * tile
  for (let y = 0; y < tile; y++)
    for (let x = 0; x < tile; x++) {
      const src = ((top + y) * width + left + x) * 4
      const dst = ((k * (tile + gap) + y) * strip.width + x) * 4
      const pitch = (tile + gap) * 4
      for (let c = 0; c < 3; c++) {
        strip.data[dst + c] = gl[src + c]
        strip.data[dst + pitch + c] = gpu[src + c]
        strip.data[dst + 2 * pitch + c] = Math.min(255, gain * Math.abs(gl[src + c] - gpu[src + c]))
      }
    }
  const [webgl2, webgpu] = files.map((data) => createHash('sha256').update(data).digest('hex'))
  report.push({
    id,
    frame: index,
    width,
    height,
    mean,
    p99,
    max,
    webgl2,
    webgpu,
    patch: { left, top, tile, mean: bins[best] / (tile * tile * 3), gain },
  })
}
await mkdir(folder, { recursive: true })
await writeFile(join(folder, 'comparison.png'), PNG.sync.write(strip))
await writeFile(join(folder, 'results.json'), JSON.stringify(report, null, 2) + '\n')
for (const row of report)
  console.log(
    row.id,
    row.frame,
    row.mean.toFixed(3),
    row.p99,
    row.max,
    row.patch.left,
    row.patch.top,
    row.patch.mean.toFixed(3),
  )
