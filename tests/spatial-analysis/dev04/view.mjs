// Offline projection of frozen trial results. No reference asset or generation path is used.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { materialSamples } from '@everlight/rendering/material'
import { captures } from '../../../docs/features/procedural-material/catalog/improvement/light.mjs'
const dir = 'docs/features/spatial-analysis/evidence-04/'
const read = (name) => JSON.parse(readFileSync(dir + name, 'utf8'))
const { summary } = read('summary.json')
const { passes } = read('replay.json')
const log = readFileSync(dir + 'ledger.jsonl', 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
const images = []
const encode = (x) =>
  Math.round(255 * (x < 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055))
for (const r of summary) {
  const b = readFileSync('artifacts/spatial-dev04/replay/' + r.run + '.f32')
  assert.equal(createHash('sha256').update(b).digest('hex'), passes.find((p) => p.run === r.run).sha256)
  const { render } = read('ir/' + r.run + '.json')
  const planes = Array.from(
    { length: 4 },
    (_, i) => new Float32Array(b.buffer, b.byteOffset + i * 262144, 65536),
  )
  const sample = materialSamples({ ...render, x: 0, y: 0, planes }, render.extentM)
  const flat = captures(sample),
    ball = captures(sample, 'sphere')
  const views = [flat.directional, flat.diffuse, ball.hdri].map((pixels, j) => {
    const png = new PNG({ width: 128, height: 128 })
    for (let i = 0; i < 16384; i++) {
      for (let c = 0; c < 3; c++) png.data[i * 4 + c] = encode(pixels[i * 3 + c])
      png.data[i * 4 + 3] = j === 2 ? 255 * ball.mask[i] : 255
    }
    return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64')
  })
  const note = log.find((x) => x.run === r.run && x.event === 'close').note
  images.push({ ...r, note, views })
}
const template = readFileSync(new URL('view.html', import.meta.url), 'utf8')
writeFileSync(
  dir + 'comparison.html',
  template.replace('/*DATA*/null', () => JSON.stringify(images).replaceAll('<', '\\u003c')),
)
