// Replay the separate 320x180 quality-option timing, including individual
// command batches or timestamp intervals and the light seen by each reader.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { quantiles, near } from '../verify/clock.mjs'
import { sha } from '../verify/records.mjs'
import { inspectClock } from './qualification.mjs'
import { checkCycles } from './approach-check.mjs'
import { readers } from './road.mjs'

const timer = '67941c95eadf0953fd46ca059aa881ef4e9db82d'
const dir = 'docs/features/graphics/v1/measurements/recovery/'
const file = (api) => dir + 'timing-' + api + '.json.gz'
const read = (f) => JSON.parse(gunzipSync(readFileSync(f)))
const drivers = { webgpu: 'review', webgl2: 'staged' }
const order = [
  '1A',
  '1B',
  '2B',
  '2A',
  '3A',
  '3B',
  '4B',
  '4A',
  '5A',
  '5B',
  'AB-A',
  'AB-B',
  'BA-B',
  'BA-A',
]
const moving = (i) => (i >= 72 && i < 104) || (i >= 120 && i < 152)
const options = ['approach', 'limited']
const references = (api) =>
  options.map((k) => read(dir + k + '-' + api + '.json.gz').records.reprojected)
function collect(api) {
  const base = 'artifacts/graphics-v1-04/' + drivers[api] + '/validation/' + api + '/timing/'
  assert.deepEqual(readdirSync(base).sort(), order.map((v) => v + '.json').sort())
  return order.map((v) => JSON.parse(readFileSync(base + v + '.json')))
}
const signature = ({ seq, z, center, revision, inner, output, hash, cycles, reads }) => [
  seq,
  z,
  center,
  revision,
  inner,
  output,
  hash,
  cycles,
  reads,
]

export function checkFrame(row, api, original) {
  const { seq, timing: t, idleMs, submitMs, reads } = row
  assert.deepEqual(signature(row), signature(original))
  assert(!('rgb' in row || 'captures' in row))
  assert(idleMs > 0 && Number.isFinite(idleMs) && submitMs >= 0 && submitMs <= idleMs)
  const { copy, next, mix, revision } = reads[0]
  readers({ shadowReads: reads, light: [copy, next, mix, revision] }, true)
  inspectClock(t, idleMs, seq + 1, api)
  if (t.gpu === null && api === 'webgpu') {
    assert.deepEqual(t.passes, [])
    return
  }
  const gl = api === 'webgl2'
  const labels = gl ? t.batches.flatMap((b) => b.labels) : t.passes.map((p) => p.label)
  assert(!labels.some((label) => label.endsWith(' read')))
  for (const label of [
    'geometry.draw',
    'terrain.draw',
    'atmosphere.aerialPrefixes',
    'lighting.direct',
    'volume.march',
    'temporal.prepare',
    'temporal.accumulate',
    'temporal.sharpen',
    'toneMapping',
    'present',
  ]) {
    assert.equal(labels.filter((x) => x === label).length, 1, label)
  }
  assert.equal(labels.filter((x) => x === 'atmosphere.aerial').length, gl ? 32 : 1)
  assert.deepEqual(labels.slice(-5), [
    'temporal.prepare',
    'temporal.accumulate',
    'temporal.sharpen',
    'toneMapping',
    'present',
  ])
  for (const p of t.passes) {
    if (p.milliseconds === null) {
      assert(
        ['geometry.emission', 'shadow.cascade0.still.masked', 'shadow.cascade1.still.masked'].includes(
          p.label,
        ),
      )
      assert.equal(p.begin, 0)
      assert.equal(p.end, 0)
    } else {
      assert(p.end > p.begin)
      near(p.milliseconds, p.end - p.begin, p.label)
    }
  }
}

export function measured(rows, control) {
  assert.equal(rows.length, 168)
  const included = rows.slice(48).filter((r) => !control || moving(r.seq))
  const half = control ? 32 : 60
  assert.equal(included.length, 2 * half)
  const counts = [0, half].map(
    (start) => included.slice(start, start + half).filter((v) => v.timing.gpu !== null).length,
  )
  assert(counts.every((v) => v >= (control ? 31 : 57)))
  const durations = (xs) => quantiles(xs.map((v) => v.timing.gpu).filter((v) => v !== null))
  const gpu = durations(included)
  const idle = quantiles(included.map((r) => r.idleMs))
  return {
    valid: gpu.n,
    gpu95: gpu.p95,
    gpu50: gpu.p50,
    idle50: idle.p50,
    idle95: idle.p95,
    move95: durations(included.filter((r) => moving(r.seq))).p95,
  }
}
const extent = (values) => {
  const { min, p50, max } = quantiles(values)
  return { min, median: p50, max, values }
}

export function costs(api, sessions = read(file(api))) {
  const [a, b] = references(api)
  const scripts = { A: new Set(), B: new Set() }
  const ids = new Set([a.id, b.id])
  const rows = []
  let last = Math.max(...[a, b].map((s) => Date.parse(s.environment.finished)))
  const hash = sha(readFileSync('examples/rendering/graphics/recovery/approach.ts'))
  assert.deepEqual(
    sessions.map((s) => s.data.visit),
    order,
  )
  for (const [i, s] of sessions.entries()) {
    const name = order[i].at(-1)
    const ref = name === 'A' ? a : b
    assert(s.id && !ids.has(s.id))
    ids.add(s.id)
    assert(Date.parse(s.started) >= last, 'interleaved device work')
    last = Date.parse(s.environment.finished)
    assert(last > Date.parse(s.started))
    assert.deepEqual(
      [
        s.api,
        s.driver,
        s.batchSize,
        s.width,
        s.height,
        s.input,
        s.build.timerPage,
        s.build.revision,
        s.build.version,
        s.data.ref,
      ],
      [
        api,
        drivers[api],
        api === 'webgpu' ? 0 : 8,
        320,
        180,
        hash,
        timer,
        ref.build.revision,
        'baseline',
        ref.id,
      ],
    )
    assert.match(s.build.script, /^[a-f0-9]{64}$/)
    scripts[name].add(s.build.script)
    assert.deepEqual(
      [s.browser, s.gpu.adapter, s.gpu.timer, s.flags],
      [ref.browser, ref.gpu.adapter, true, ref.flags],
    )
    for (const stats of [s.stats, s.data.released]) {
      assert.equal(stats.textures + stats.buffers, 0)
      if (api === 'webgpu') assert.equal(stats.submissions, 168)
    }
    for (const [seq, row] of s.data.rows.entries()) {
      assert.equal(row.seq, seq)
      checkCycles(row.cycles, seq, s.data.rows[seq - 1]?.cycles)
      checkFrame(row, api, ref.data.rows[seq])
    }
    rows.push(measured(s.data.rows, i >= 10))
  }
  assert.equal(scripts.A.size, 1)
  assert.equal(scripts.B.size, 1)
  assert.notDeepEqual(scripts.A, scripts.B)
  const trials = rows.slice(0, 10)
  const series = ['A', 'B'].map((name) => {
    const data = trials.filter((_, i) => order[i].endsWith(name))
    assert.equal(data.length, 5)
    return {
      name,
      valid: data.reduce((n, r) => n + r.valid, 0),
      gpu95: extent(data.map((r) => r.gpu95)),
      gpu50: extent(data.map((r) => r.gpu50)),
      move95: extent(data.map((r) => r.move95)),
      idle50: extent(data.map((r) => r.idle50)),
    }
  })
  const orders = [
    [10, 11],
    [13, 12],
  ].map(([i, j]) => {
    const base = rows[i],
      treatment = rows[j]
    return {
      base,
      treatment,
      idle50: treatment.idle50 / base.idle50,
      idle95: treatment.idle95 / base.idle95,
    }
  })
  return { series, orders, change: series[1].gpu95.median / series[0].gpu95.median - 1 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = process.argv.includes('--archive')
  const local = archive || process.argv.includes('--local')
  const out = {}
  for (const api of Object.keys(drivers)) {
    if (process.argv.some((v) => Object.hasOwn(drivers, v)) && !process.argv.includes(api)) continue
    const records = local ? collect(api) : read(file(api))
    out[api] = costs(api, records)
    if (archive)
      writeFileSync(file(api), gzipSync(JSON.stringify(records), { level: 9 }), { flag: 'wx' })
    if (local) assert.deepEqual(records, read(file(api)))
  }
  console.log(JSON.stringify(out, null, 2))
}
