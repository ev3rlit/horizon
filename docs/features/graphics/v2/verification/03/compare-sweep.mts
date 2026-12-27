// Compare displayed code values against a single, unjittered sample of each view.
// The reference is useful for locating trails. It is not an antialiasing ground truth.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { comparePixels } from '../../../../../../examples/procedural-modeling/rally/picture-diff'

const [root, base, current] = process.argv.slice(2)
const json = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file + '.json'), 'utf8'))
const device = json(root, 'device')
const reference = json(root, 'single')
const normal = json(root, 'normal')
const reports = [base, current].map((dir) => json(dir, 'report'))
for (const r of reports) {
  assert.equal(r.stage, 'complete')
  assert.equal(r.adapter, device.adapter)
  assert.equal(r.browser, device.browser)
  assert.equal(r.api, device.api)
  assert.equal(r.variant, 'M1R1')
  assert.equal(r.lightingStage, 'photo')
}
assert.equal(reference.length, 120)
assert.equal(normal.length, 120)
const image = (folder: string, name: string, sha256: string) => {
  const bytes = readFileSync(join(folder, name + '.png'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256)
  const { width, height, data } = PNG.sync.read(bytes)
  assert.equal(width, 1920)
  assert.equal(height, 1080)
  return data
}
const rows = Array.from({ length: 120 }, (_, i) => {
  const name = 'C-' + i
  const single = image(root, 'single-' + name, reference[i].sha256)
  image(root, 'normal-' + name, normal[i].sha256)
  const measures = [base, current].map((dir, k) => {
    const row = reports[k].frames.find((f: { name: string }) => f.name === name)
    assert.equal(row.sweep, i)
    assert.equal(row.first.cut, i === 0)
    const { mean, p95, p99, max, x, y } = comparePixels(image(dir, name, row.sha256), single, 1920)
    return { mean, p95, p99, max, x, y }
  })
  return { name, measures }
})
const summary = reports.map((report, i) => ({
  build: report.build,
  mean: rows.reduce((s, r) => s + r.measures[i].mean, 0) / rows.length,
  worstPixel: Math.max(...rows.map((r) => r.measures[i].max)),
}))
const improved = rows.filter((r) => r.measures[1].mean < r.measures[0].mean).length
console.log(JSON.stringify({ device, summary, improved, rows }))
