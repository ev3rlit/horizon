// Recheck a saved 04C cut without loading the engine, a GPU or a browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const dir = 'docs/features/virtualized-field/evidence/04/'
const read = (name) => JSON.parse(readFileSync(dir + name + '.json', 'utf8'))
const series = process.argv[2] ?? 'c2'
assert.match(series, /^c[23]$/)
const cpu = read(series + '-delta-cpu'),
  gpu = read(series + '-delta-gpu')
const a = read('base'),
  b = read('c1'),
  c = read(series)
const n = 32768
assert.equal(cpu.samples.length, 25)
assert.equal(cpu.cpu, c.runs[0].machine.cpu)
assert.equal(gpu.cpu, cpu.cpu)
assert.deepEqual(
  gpu.devices.map((d) => d.api),
  ['webgpu', 'webgl2'],
)
for (const { inputs } of [cpu, gpu])
  for (const [p, hash] of Object.entries(inputs)) {
    const known = c.inputs[p] ?? c.checks[p] ?? c.changes[p]?.[1]
    assert.equal(hash, known, p)
    if (process.argv.includes('--source'))
      assert.equal(hash, createHash('sha256').update(readFileSync(p)).digest('hex'), p)
  }
for (const d of gpu.devices) {
  assert.equal(d.adapter, c.runs[0].machine[d.api])
  assert.equal(d.chrome, c.runs[0].machine.chrome)
  assert.equal(d.samples.length, cpu.samples.length)
  for (const [i, g] of d.samples.entries()) {
    const x = cpu.samples[i]
    for (const key of ['kind', 'percent', 'x', 'changed']) assert.equal(g[key], x[key])
    assert.equal(x.ms.length, 5)
    assert.ok(x.ms.every((ms) => ms > 0))
    assert.equal(g.changed, x.opticalCells)
    assert.equal(x.pinCopyBytes + x.opticalCopyBytes, 0)
    assert.equal(g.submitted.length, g.commands)
    assert.ok(g.commands <= 64 && g.bytes <= 4 * n && g.observed >= g.bytes)
    assert.ok(g.error.maximum <= 0.005 && g.error.mean <= 0.001)
    let end = 0,
      total = 0
    for (const w of g.submitted) {
      assert.ok(
        w.id.includes('sampled.density') && w.offset >= end && w.offset % 16 === 0 && w.bytes % 16 === 0,
      )
      end = w.offset + w.bytes
      assert.ok(end <= 4 * n)
      total += w.bytes
    }
    assert.equal(total, g.bytes)
    if (g.changed === 0) {
      assert.equal(g.bytes, 0)
      assert.equal(x.allocatedPageBytes + x.pages + x.summaries, 0)
    }
    if (g.changed === n) assert.equal(g.bytes, 4 * n)
    if (g.kind === 'edge')
      assert.ok(g.bytes > 0 && g.bytes < 4 * n && g.changed === 216 && x.inputBytes === 1728)
    if (g.kind === 'cluster' && g.percent < 50) assert.equal(g.bytes, 16 * Math.ceil(g.changed / 4))
  }
  for (const kind of ['cluster', 'scatter']) {
    const group = d.samples.filter((s) => s.kind === kind)
    assert.deepEqual(
      group.map((s) => s.percent),
      [0, 1, 5, 10, 25, 50, 100],
    )
    for (const g of group) assert.equal(g.changed, Math.round((g.percent * n) / 100))
  }
}
const med = (list) => [...list].sort((x, y) => x - y)[2]
const rank = (cut, path, p) =>
  cut.runs.map(({ raw }) => {
    const values = path === 'transport' ? raw.cpu.filter((_, i) => i % 3 === 2) : raw[path]
    assert.deepEqual(raw[path], values)
    assert.equal(values.length, path === 'transport' ? 200 : 600)
    return [...values].sort((x, y) => x - y)[Math.ceil((p * values.length) / 100) - 1]
  })
for (const [path, limit] of Object.entries({
  cpu: 16.67,
  worker: 16.67,
  transport: 8,
  webgpu: 16.67,
  webgl2: 33.34,
  particles: 16.67,
})) {
  const p95 = rank(c, path, 95),
    p99 = med(rank(c, path, 99))
  const baseline = med(rank(b, path, 95))
  assert.ok(med(p95) <= limit, path)
  for (const prior of [a, b]) {
    assert.ok(p99 <= 1.05 * med(rank(prior, path, 99)), path + ' p99')
    const prior95 = med(rank(prior, path, 95))
    if (prior95 <= limit) assert.ok(med(p95) <= 1.05 * prior95, path + ' p95')
    else assert.ok(p95.filter((v) => v < prior95).length >= 4, path + ' wins')
  }
  console.log(path, baseline, '->', med(p95), 'p99', p99)
}
for (const [i, r] of c.runs.entries()) {
  assert.equal(r.passed >= 66, true)
  assert.deepEqual(r.machine, b.runs[i].machine)
  assert.deepEqual(r.profile, b.runs[i].profile)
  assert.deepEqual(r.images, b.runs[i].images)
  assert.deepEqual(r.cold.digest, b.runs[i].cold.digest)
  for (const path of ['cpu', 'worker'])
    for (const key of ['displaySha256', 'stateSha256', 'transferBytes'])
      assert.equal(r.cpu[path][key], b.runs[i].cpu[path][key])
}
console.log('25 CPU and device inputs, 5 replays, both reference gates and all image digests match.')
