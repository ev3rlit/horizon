// Offline companion for a local capture set. It never launches a renderer,
// updates a measurement or embeds a movie in the production demo.
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const root = process.argv[2] ?? 'artifacts/wilderness'
const file = (name) => join(root, name)
const json = (name) => JSON.parse(readFileSync(file(name + '.json'), 'utf8'))
const inputs = json('coverage')
const versions = new Set()
const artifacts = []
const quantile = (xs, p) => xs.toSorted((a, b) => a - b)[Math.ceil(xs.length * p) - 1]
for (const { hardware, views } of inputs.reports) {
  versions.add(hardware.bundle)
  const suffix = hardware.api + '-' + hardware.size[1]
  const read = (key) => {
    const result = JSON.parse(gunzipSync(readFileSync(file(key + '.json.gz'))))
    versions.add(result.facts.bundle)
    assert.deepEqual(result.facts.size, hardware.size)
    assert.equal(result.facts.api, hardware.api)
    return result
  }
  const a = read('full-' + suffix)
  const b = read('repeat-' + suffix)
  const flight = read('soak-' + suffix)
  const forest = read('forest-' + suffix)
  const stress = [1, 2, 4, 8].map((reach) => read('stress-' + suffix + '-' + reach).aggregate)
  const rows = flight.runs[0].rows
  const slices = Array.from({ length: 75 }, () => [])
  for (const row of rows) slices[Math.floor((row.now - rows[0].now) / 1000)].push(row)
  const bins = slices.map((group) => {
    const cadence = group.map((r) => r.ms)
    const count = group.map((r) => r.candidates)
    return [quantile(cadence, 0.95), Math.max(...cadence), Math.max(...count), group.length]
  })
  const records = views.map(({ id, pixels, lower }) => {
    for (const name of [suffix + '-' + id + '.jpg', 'layers-' + suffix + '-' + id + '.png'])
      assert.ok(statSync(file(name)).size > 1000, name)
    const capture = (x) => x.runs.find((r) => r.view === id).totals
    return { id, pixels, lower, a: capture(a), b: capture(b) }
  })
  artifacts.push({
    suffix,
    hardware,
    records,
    bins,
    stress,
    chrome: a.facts.chrome,
    a: a.aggregate,
    b: b.aggregate,
    flight: flight.aggregate,
    forest: forest.aggregate,
  })
}
let template = readFileSync(new URL('./review.html', import.meta.url), 'utf8')
for (const name of ['walk', 'forest', 'flight']) {
  const clip = json(name)
  versions.add(clip.hardware.bundle)
  assert.ok([name + '.webm', name + '.mp4'].includes(clip.info.file))
  assert.equal(statSync(file(clip.info.file)).size, clip.info.bytes)
  template = template.replace(name + '.mp4', clip.info.file)
}
assert.equal(artifacts.length, 4)
assert.equal(versions.size, 1, 'Mixed production bundles')
const device = inputs.reports.find((r) => r.hardware.api === 'webgl2').hardware.renderer
const hardwareLabel = /Metal Renderer: ([^,]+)/.exec(device)?.[1] ?? String(device)
const evidence = JSON.stringify({ layers: inputs.layers, artifacts, hardwareLabel }).replaceAll(
  '<',
  '\\u003c',
)
const path = file('review.html')
writeFileSync(
  path,
  template.replace('<!--evidence-->', () => evidence),
)
console.log('Open', path, 'from its capture directory')
