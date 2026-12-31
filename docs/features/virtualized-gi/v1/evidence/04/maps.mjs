// Visualize numerical film samples, never a tone-mapped product screenshot.
// Fixed transfer on both sides. Do not autoscale a nearly zero frame.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { hash, fixture } from '../03/collect.mjs'
import { film } from './film.mjs'
const [label, ids = 'tower-fhd,basin-fhd', apis = 'webgpu,webgl2', prior = 'V0'] = process.argv.slice(2)
const out = join(import.meta.dirname, 'maps', label)
mkdirSync(out, { recursive: true })
const color = (tone, offset) => Math.max(0, Math.min(255, Math.round(tone + offset)))
const intensity = (x) => Math.min(1, Math.log2(1 + 8 * Math.max(x, 0)) / 9)
const y = (data, j) => 0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]
function write(id, size, fill) {
  const [width, height] = size
  const png = new PNG({ width, height })
  const a = png.data
  for (let i = 0; i < width * height; i++) {
    const k = i * 4
    const c = fill(i)
    a[k] = c[0]
    a[k + 1] = c[1]
    a[k + 2] = c[2]
    a[k + 3] = 255
  }
  const path = join(out, id + '.png')
  const encoded = PNG.sync.write(png, { colorType: 2 })
  if (!existsSync(path)) writeFileSync(path, encoded, { flag: 'wx' })
  else assert.equal(hash(readFileSync(path)), hash(encoded))
  return hash(encoded)
}
function layers(label, api, id) {
  const folder = join('artifacts/virtualized-gi/04', label, 'layers')
  const manifest = readFileSync(join(folder, 'standalone-' + api + '-' + id + '-V-1-layers.json'))
  const record = JSON.parse(manifest)
  assert(record.independentClosure && record.closure.pass, 'unclosed data')
  const values = (key) => {
    const data = readFileSync(join(folder, record.files[key].name))
    assert.equal(hash(data), record.files[key].sha256)
    return key === 'surface' ? data : new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
  }
  return {
    i: values('indirect'),
    mask: values('surface'),
    c: values('confidence'),
    input: hash(manifest),
    frame: record.frame,
  }
}
for (const id of ids.split(',')) {
  const v = fixture.views.find((q) => q.id === id)
  const first = film(v, 1306),
    second = film(v, 1879)
  const instance = first.read('instance', Int32Array)
  const other = second.read('instance', Int32Array)
  assert.deepEqual(instance, other)
  const a = first.read('indirect'),
    b = second.read('indirect')
  const rgb = (data, k) => [0, 1, 2].map((j) => Math.round(intensity(data[k + j]) * 255))
  const reference =
    label === prior
      ? write(id + '-reference', v.size, (i) => {
          const k = 3 * i
          return [0, 1, 2].map((j) => Math.round(intensity(0.5 * (a[k + j] + b[k + j])) * 255))
        })
      : null
  for (const api of apis.split(',')) {
    const before = layers(prior, api, id),
      after = label === prior ? before : layers(label, api, id)
    assert.deepEqual(after.frame, before.frame)
    assert.deepEqual(after.frame, {
      viewKey: v.stillView[0],
      sourceKey: v.source[0],
      time: 7.68,
      size: v.size,
    })
    const prefix = api + '-' + id + '-'
    const report = {
      api,
      id,
      size: v.size,
      source: [before.input, after.input],
      reference,
      images: {},
      valid: 0,
      positive: 0,
      high: 0,
      gained: 0,
      lost: 0,
      unchanged: 0,
      absoluteDifference: 0,
      lessError: 0,
      moreError: 0,
      sourceMismatch: 0,
    }
    const files = report.images
    files.indirect = write(prefix + 'indirect', v.size, (i) => rgb(after.i, i * 3))
    files.confidence = write(prefix + 'support', v.size, (i) => {
      if (instance[i] < 0) return [0, 0, 0]
      report.valid++
      const c = after.mask[i] ? after.c[i] : 0,
        old = before.mask[i] ? before.c[i] : 0
      report.sourceMismatch += Number(!after.mask[i])
      report.positive += Number(c > 0)
      report.high += Number(c >= 0.8)
      report.gained += Number(c >= 0.8 && old < 0.8)
      report.lost += Number(c < 0.8 && old >= 0.8)
      if (!c) return [20, 25, 33]
      if (c >= 0.8) return [255, Math.round(185 + (70 * (c - 0.8)) / 0.2), 115]
      return [25, Math.round(76 + 185 * c), Math.round(128 + 155 * c)]
    })
    const score = JSON.parse(
      readFileSync(join(import.meta.dirname, 'quality', label, api, id + '.json')),
    )
    assert.deepEqual([report.valid, report.high], [score.coverage.visible, score.coverage.covered])
    if (label !== prior) {
      files.difference = write(prefix + 'error-change', v.size, (i) => {
        const k = i * 3
        const ref = (y(a, k) + y(b, k)) * 0.5
        const delta = Math.abs(y(before.i, k) - ref) - Math.abs(y(after.i, k) - ref)
        const f = 255 * intensity(Math.abs(delta))
        report.absoluteDifference += Math.abs(y(after.i, k) - y(before.i, k))
        if (delta === 0) {
          report.unchanged++
          return [0, 0, 0]
        }
        if (delta > 0) {
          report.lessError++
          return [color(0.1 * f, 0), color(0.9 * f, 12), color(f, 14)]
        }
        report.moreError++
        return [color(f, 14), color(0.5 * f, 6), color(0.12 * f, 2)]
      })
    }
    writeFileSync(join(out, prefix + 'map.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(api, id, report.valid, report.high, report.gained, report.lost)
  }
}
