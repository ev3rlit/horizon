import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { json, sha } from '../sequence/store.mjs'
import { measureRGB } from '../../tests/pixels.mjs'
import { base, root, modes } from './plan.mjs'

const data = JSON.parse(await readFile(join(root, 'captures.json'), 'utf8'))
assert.equal(data.base, base)
const round = (n, d = 2) => +n.toFixed(d)
// Sample opaque display RGB on a regular grid. These describe tonal
// spread and edges, not perceptual quality or correctness of the sun.
function distribution(bytes) {
  const { width, height, data } = PNG.sync.read(bytes)
  const dx = Math.max(1, Math.floor(width / 160)),
    dy = Math.max(1, Math.floor(height / 90))
  const cols = Math.floor(width / dx),
    rows = Math.floor(height / dy)
  const freq = new Map(),
    luma = []
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = (j * dy * width + i * dx) * 4,
        r = data[k],
        g = data[k + 1],
        b = data[k + 2]
      const bin = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4)
      freq.set(bin, (freq.get(bin) ?? 0) + 1)
      luma.push(0.2126 * r + 0.7152 * g + 0.0722 * b)
    }
  const ratios = [...freq.values()].map((n) => n / luma.length)
  let edges = 0
  for (let j = 1; j < rows; j++)
    for (let i = 1; i < cols; i++) {
      const k = (j - 1) * cols + i - 1
      if (Math.max(Math.abs(luma[k] - luma[k + 1]), Math.abs(luma[k] - luma[k + cols])) > 12) edges++
    }
  luma.sort((a, b) => a - b)
  const percentile = (f) => luma[Math.floor(f * luma.length)]
  return {
    edgeDensity: round(edges / ((cols - 1) * (rows - 1)), 3),
    colorEntropyBits: round(ratios.reduce((total, p) => total - p * Math.log2(p), 0)),
    dominantColorShare: round(Math.max(...ratios), 3),
    luminance: {
      p5: round(percentile(0.05), 1),
      p95: round(percentile(0.95), 1),
      contrast: round(percentile(0.95) - percentile(0.05), 1),
    },
  }
}
const { records } = data
for (const row of records) {
  const read = (id) => readFile(join(root, 'images', row.images[id].file))
  const current = await read('live')
  for (const [k, image] of Object.entries(row.images)) {
    const bytes = await read(k)
    assert.equal(sha(bytes), image.sha256)
    assert.equal(bytes.readUInt32BE(16), data.width)
    assert.equal(bytes.readUInt32BE(20), data.height)
    const { mean, p99, max, sigma } = measureRGB(current, bytes)
    assert.ok(sigma > 8, row.key + ' · ' + sigma)
    image.delta = { mean: round(mean, 3), p99, max }
    if (['before', 'live', 'path'].includes(k)) image.distribution = distribution(bytes)
  }
  const { mean, p99, max } = measureRGB(await read('legacy'), await read('relit'))
  row.lightDelta = { mean: round(mean, 3), p99, max }
  console.log(
    row.key,
    row.images.before.delta.mean,
    row.images.path?.delta.mean ?? '–',
    row.lightDelta.mean,
  )
}
// Only link a reel from the same renderer + local data. Old output files
// can remain in this directory between runs without leaking into a review.
let movie = false
if (process.env.REEL) {
  const report = JSON.parse(await readFile(join(process.env.REEL, 'report.json'), 'utf8'))
  assert.equal(report.engine, data.engine, '영상과 검토 화면의 엔진 또는 에셋이 다릅니다.')
  const bytes = await readFile(join(process.env.REEL, 'film.mp4'))
  const hash = sha(bytes)
  assert.equal(hash, report.mp4.sha256, '영상 파일이 보고서와 다릅니다.')
  await writeFile(join(root, 'film.mp4'), bytes)
  movie = { frames: report.frames, sha256: hash }
}
const review = { ...data, modes, movie }
await writeFile(join(root, 'measurements.json'), json(review))
const script = JSON.stringify(review).replaceAll('<', '\\u003c')
await writeFile(join(root, 'data.js'), 'window.series=' + script + '\n')
for (const name of ['index.html', 'review.css', 'review.js'])
  await copyFile(new URL(name, import.meta.url), join(root, name))
console.log(join(root, 'index.html'))
