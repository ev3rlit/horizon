import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'

const root = process.env.OUT ?? 'artifacts/landscape'
const load = (name) => readFile(join(root, name))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const report = JSON.parse(await load('results.json'))
const compressed = await load('samples.json.gz')
assert.equal(
  hash(compressed),
  report.samplesSha256,
  'timings and screenshots must come from the same run',
)
const samples = JSON.parse(gunzipSync(compressed))
const { settings, device, system } = report
assert.deepEqual(samples.recordColumns, ['intervalMs', 'cpuMs', 'triangles', 'calls'])
assert.equal(samples.frames.length, settings.frames)
const pairs = []
const evidence = { samplesSha256: report.samplesSha256, worlds: {} }

// Verify nearest-rank percentiles from the compressed trace independently
// of the runner. Frame time, JS submission and timestamp queries are distinct.
const round = (v, d = 4) => Number(v.toFixed(d))
function verify(rows, stats, key, column) {
  const values = rows
    .map((r) => r[column])
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  if (!values.length) return assert.equal(stats, null, key)
  assert.equal(stats.n, values.length, key)
  // Summation order can change the final bit at a rounding midpoint.
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length
  assert.ok(Math.abs(stats.mean - mean) <= 0.00005001, key)
  for (const [name, rank] of [
    ['p50', 0.5],
    ['p95', 0.95],
    ['p99', 0.99],
    ['max', 1],
  ])
    assert.equal(stats[name], round(values[Math.ceil(rank * values.length) - 1]), key + ' ' + name)
}
function audit(label, records, expected, stamps = []) {
  assert.ok(
    records.length > 0 && records.every((row) => row.length === 4 && row.every(Number.isFinite)),
    label,
  )
  for (const [i, k] of ['interval', 'cpu', 'triangles', 'calls'].entries())
    verify(records, expected[k], label + ' ' + k, i)
  verify(stamps, expected.gpu, label + ' render window', 'elapsed')
}
// Same luminance and 4-bit/channel grid as a canvas inspection. These
// describe composition, never a higher-is-better score for realism.
function metrics(bytes) {
  const { width: w, height: h, data } = PNG.sync.read(bytes)
  assert.equal(w, settings.width)
  assert.equal(h, settings.height)
  const sx = Math.max(1, Math.floor(w / 160)),
    sy = Math.max(1, Math.floor(h / 90))
  const cols = Math.floor(w / sx),
    rows = Math.floor(h / sy)
  const luma = [],
    bins = new Uint32Array(4096)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const i = 4 * (y * sy * w + x * sx),
        r = data[i],
        g = data[i + 1],
        b = data[i + 2]
      luma.push(0.2126 * r + 0.7152 * g + 0.0722 * b)
      bins[(r >> 4) * 256 + (g >> 4) * 16 + (b >> 4)]++
    }
  let edges = 0,
    entropy = 0
  for (let y = 0; y < rows - 1; y++)
    for (let x = 0; x < cols - 1; x++) {
      const i = y * cols + x
      if (Math.max(Math.abs(luma[i] - luma[i + 1]), Math.abs(luma[i] - luma[i + cols])) > 12) edges++
    }
  for (const n of bins)
    if (n) {
      const p = n / luma.length
      entropy -= p * Math.log2(p)
    }
  luma.sort((a, b) => a - b)
  const q = (p) => luma[Math.floor(p * luma.length)]
  return {
    samples: luma.length,
    p5: round(q(0.05), 1),
    p95: round(q(0.95), 1),
    contrast: round(q(0.95) - q(0.05), 1),
    colorEntropyBits: round(entropy, 2),
    edgeDensity: round(edges / ((cols - 1) * (rows - 1)), 3),
    dominantColorShare: round(Math.max(...bins) / luma.length, 3),
  }
}
for (const id of ['06-namib', '05-landmannalaugar']) {
  const r = report.worlds[id],
    data = samples.worlds[id]
  const observations = (evidence.worlds[id] = {})
  assert.equal(data.runs.length, settings.rounds * 6)
  assert.equal(data.art.length, 4)
  for (const [category, trials] of [
    ['queue', data.runs],
    ['art', data.art],
  ]) {
    for (const [mode, stats] of Object.entries(r[category])) {
      const matches = trials.filter((t) => t.mode === mode)
      assert.equal(matches.length, category === 'queue' ? settings.rounds * 2 : 2)
      assert.ok(matches.every((t) => t.sample.records.length === settings.frames))
      audit(
        id + ' ' + category + ' ' + mode,
        matches.flatMap((t) => t.sample.records),
        stats,
        matches.flatMap((t) => t.query),
      )
    }
  }
  for (const k of ['raf', 'playback']) {
    const records = data[k].records
    audit(id + ' ' + k, records, r[k])
    assert.equal(round((records.length * 1000) / records.reduce((a, v) => a + v[0], 0)), r[k].fps)
  }
  for (const [k, v] of Object.entries(data.stress)) audit(id + ' ' + k, v.records, r.stress[k])
  for (const [k, v] of Object.entries(r.pixels)) {
    const png = await load(id + '-' + k + '.png')
    assert.equal(hash(png), v.sha256, id + ' ' + k)
    const view = (observations[k] = { release: metrics(png) })
    if (!v.control) continue
    const before = await load(id + '-control-' + k + '.png')
    assert.equal(hash(before), v.controlSha256, id + ' control ' + k)
    view.control = metrics(before)
    pairs.push({
      id,
      k,
      seconds: v.seconds,
      fov: v.pose.fov,
      before: before.toString('base64'),
      after: png.toString('base64'),
    })
  }
  console.log(id, Object.keys(observations).length, 'PNG checks and raw timing summaries passed')
}
const worlds = Object.fromEntries(
  Object.entries(report.worlds).map(([id, r]) => [
    id,
    {
      playback: r.playback,
      queue: r.queue,
      art: r.art,
      maxError: Math.max(...Object.values(r.pixels).map((p) => p.full.max)),
      views: Object.keys(r.pixels).length,
    },
  ]),
)
const template = await readFile(new URL('./landscape.html', import.meta.url), 'utf8')
const json = JSON.stringify({ pairs, worlds, settings, device, system }).replaceAll('<', '\\u003c')
await writeFile(join(root, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n')
const marker = /<script id="payload" type="application\/json">\s*null\s*<\/script>/
assert.ok(marker.test(template))
await writeFile(
  join(root, 'compare.ko.html'),
  template.replace(marker, (match) => match.replace('null', () => json)),
)
console.log(join(root, 'compare.ko.html'))
