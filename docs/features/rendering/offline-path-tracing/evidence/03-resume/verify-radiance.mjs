// Offline, replayable audit. Only Node built-ins and the submitted binary64 buffers.
// Recompute the statistics from the nine interleaved channels, not from the table.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

// A comparison run may supply fresh data; tolerances always come from the fixed 02 fixtures.
export const readEvidence = (path) =>
  readFileSync(
    process.argv[2] &&
      !path.startsWith('../') &&
      !['raster-initial.json', 'reopened-initial.json', 'scan-webgl2-2-initial.json'].includes(path)
      ? resolve(process.argv[2], path)
      : new URL(path, import.meta.url),
  )
const read = readEvidence
const hash = (b) => createHash('sha256').update(b).digest('hex')
const json = (path) => JSON.parse(read(path + '.json'))
const fixture = (name) => json('../../fixtures/02/' + name)
const { statistics, reference, seeds, spp } = fixture('criteria')
const { views } = fixture('shots')
const areas = views.map((v) =>
  Object.fromEntries(Object.entries(v.roi).map(([k, [, , w, h]]) => [k, w * h])),
)
areas.push({ mask: fixture('d06').mask.length })
const close = (v, expected) =>
  assert(
    Math.abs(v - expected) < 1e-10 * Math.max(1, Math.abs(expected)),
    JSON.stringify({ v, expected }),
  )
function load(file, sha) {
  const b = read(file)
  assert.equal(hash(b), sha, file)
  assert.equal(b.length % 72, 0)
  return Float64Array.from({ length: b.length / 8 }, (_, i) => b.readDoubleLE(8 * i))
}
function measure(region, ref, actual, other = ref) {
  assert.equal(actual.length, ref.length)
  assert.equal(other.length, ref.length)
  const results = {}
  let index = 0
  for (const [id, size] of Object.entries(region)) {
    let diff = 0,
      light = 0,
      sq = 0,
      sqRef = 0
    for (let i = 0; i < size; i++) {
      for (const c of [0, 1, 2]) {
        const k = index + c
        const component = (values) => values[k] + values[k + 3] + values[k + 6]
        const r = component(ref)
        const d = component(actual) - component(other)
        const weight = [0.2126, 0.7152, 0.0722][c]
        assert(Number.isFinite(r) && Number.isFinite(d))
        diff += weight * d
        light += weight * r
        sq += d * d
        sqRef += r * r
      }
      index += 9
    }
    const rmse = Math.sqrt(sq / (size * 3))
    results[id] = {
      rmse,
      nrmse: rmse / Math.max(0.01, Math.sqrt(sqRef / (size * 3))),
      bias: diff / Math.max(0.01 * size, light),
    }
  }
  assert.equal(index, actual.length)
  return results
}
const average = (values) => values.reduce((sum, v) => sum + v, 0) / values.length
function median(values) {
  assert.equal(values.length, 8)
  const sorted = values.toSorted((a, b) => a - b)
  return (sorted[3] + sorted[4]) / 2
}
function verifyInterval(row) {
  const { differences: d } = row
  assert.equal(d.length, 8)
  const m = average(d)
  const delta = 2.364624 * Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / 56)
  close(row.mean, m)
  close(row.lower, m - delta)
  close(row.upper, m + delta)
}
function measureLights() {
  const labels = ['open', 'off', 'shut', 'both', 'east', 'west']
  const ref = json('light/open')
  assert(ref.center.maxWidthM <= 0.0005 && ref.areas.receiver === 256)
  const samples = new Map()
  for (const label of labels) {
    const record = json('light/' + label)
    const sand = 'receiver' in record.areas
    if (sand) {
      assert.deepEqual(record.center, ref.center)
      assert.deepEqual(record.areas, ref.areas)
    } else assert.deepEqual(record.areas, { left: areas[2].left, right: areas[2].right })
    assert.equal(record.rows.length, seeds.length * spp.length)
    for (const seed of seeds) {
      const rows = record.rows.filter((r) => r.seed === seed)
      assert.deepEqual(
        rows.map((r) => r.count),
        spp,
      )
      assert.equal(new Set(rows.map((r) => r.key)).size, 1)
      const row = rows.at(-1)
      assert.equal(row.paths, Object.values(record.areas).reduce((a, b) => a + b, 0) * row.count)
      assert.match(row.samples, /^[0-9a-f]{64}$/)
      for (const r of rows)
        for (const zone of Object.keys(record.areas)) {
          const z = r.zones[zone]
          assert.equal(z.channels.length, 9)
          assert(z.channels.every(Number.isFinite))
          const y = (n) =>
            0.2126 * z.channels[n] + 0.7152 * z.channels[n + 1] + 0.0722 * z.channels[n + 2]
          close(z.emission, y(0))
          close(z.direct, y(3))
          close(z.indirect, y(6))
          close(z.Y, y(0) + y(3) + y(6))
        }
      samples.set(label + '.' + seed, row.zones)
    }
  }
  function pair(a, b, zone, channel, relative = false) {
    const value = (label, seed) => {
      const s = samples.get(label + '.' + seed)[zone]
      return typeof channel === 'number' ? s.channels[channel] : s[channel]
    }
    const differences = seeds.map((seed) => {
      const before = value(a, seed),
        after = value(b, seed)
      if (relative) assert(before > 0)
      return (before - after) / (relative ? before : 1)
    })
    const mean = average(differences)
    const d =
      statistics.t7 *
      Math.sqrt(
        differences.reduce((s, x) => s + (x - mean) ** 2, 0) / (seeds.length * (seeds.length - 1)),
      )
    return { mean, lower: mean - d, upper: mean + d, differences }
  }
  const { effects, leakage, sun } = json('light/effects')
  const linked = (a, b) => {
    verifyInterval(a)
    for (const [i, d] of a.differences.entries()) close(d, b.differences[i])
  }
  const sand = {}
  for (const name of ['off', 'shut']) {
    const compare = (k, relative = false) => pair('open', name, 'receiver', k, relative)
    linked(effects[name].direct, compare('direct', true))
    linked(effects[name].indirect, compare('indirect'))
    const direct = [3, 4, 5].map((k) => compare(k, true))
    const indirect = [6, 7, 8].map((k) => compare(k))
    assert(direct.every((x) => x.lower >= -0.01 && x.upper <= 0.01))
    assert(indirect.every((x) => x.lower > 0))
    sand[name] = { direct, indirect }
  }
  linked(leakage, pair('shut', 'both', 'receiver', 'indirect'))
  for (const zone of ['left', 'right']) linked(sun[zone], pair('east', 'west', zone, 'Y'))
  return sand
}

export function verifyRadiance() {
  const { effects, leakage, sun } = json('light/effects')
  for (const variant of ['off', 'shut']) {
    const { direct, indirect } = effects[variant]
    verifyInterval(direct)
    verifyInterval(indirect)
    assert(direct.lower >= -0.01 && direct.upper <= 0.01 && indirect.lower > 0)
  }
  verifyInterval(leakage)
  assert(leakage.differences.every((x) => Math.abs(x) <= 1e-12))
  for (const k of ['left', 'right']) verifyInterval(sun[k])
  assert(sun.left.upper < 0 && sun.right.lower > 0)
  for (const name of ['effects', 'off', 'open', 'both', 'shut', 'east', 'west'])
    assert.deepEqual(json('light/' + name), json('light-reopened/' + name))
  const seal = hash(read('stratified/sealed.json'))
  assert.equal(seal, '9429bee45cf9df48aecf640a65be7f421f789924e9db80f3dade96598c713027')
  const basis = json('stratified/sealed')
  assert.equal(hash(read('stratified/sources.sha256')), basis.implementation)
  assert.deepEqual(basis.reference, reference)
  assert.deepEqual(spp, [16, 64, 256])
  const result = { seal, split: {}, uniform: {}, grouped: {}, sand: measureLights() }
  for (const [i, name] of ['structure', 'desert', 'detail', 'room'].entries()) {
    const region = areas[i]
    const { halves, mean, zones } = basis.results[name]
    const [a, b] = reference.seeds.map((seed, k) =>
      load('stratified/' + name + '.' + seed + '.f64', halves[k]),
    )
    const ref = load('stratified/' + name + '.mean.f64', mean)
    assert.deepEqual(
      ref,
      a.map((x, i) => (x + b[i]) * 0.5),
    )
    const split = measure(region, ref, a, b)
    for (const [area, metrics] of Object.entries(split)) {
      assert(
        metrics.nrmse <= reference.maxSplitNRMSE && Math.abs(metrics.bias) <= reference.maxSplitBias,
      )
      for (const [key, value] of Object.entries(metrics)) close(value, zones[area][key])
      result.split[name + '.' + area] = metrics
    }
    for (const mode of ['uniform', 'grouped']) {
      const shot = json(mode + '/' + name)
      assert.equal(shot.seal, seal)
      const verified = json('triangles/' + name + '.input')
      assert.equal(verified.sha256, basis.results[name].input)
      assert.deepEqual(shot.frame, verified.frame)
      assert.equal(shot.rows.length, seeds.length * spp.length)
      assert(shot.maxPassError <= statistics.linearAbsolute)
      const points = spp.map((n) =>
        seeds.map((seed) => {
          const row = shot.rows.find((r) => r.spp === n && r.seed === seed)
          assert.equal(row.file, name + '.' + seed + '.' + n + '.f64')
          const data = load(mode + '/' + row.file, row.sha256)
          assert(row.pass >= 0 && row.pass <= shot.maxPassError && data.every(Number.isFinite))
          const calculated = measure(region, ref, data)
          for (const [area, metrics] of Object.entries(calculated))
            for (const [key, value] of Object.entries(metrics)) close(value, row.zones[area][key])
          return calculated
        }),
      )
      for (const area of Object.keys(region)) {
        const rows = points.map((p, i) => ({
          spp: spp[i],
          rmse: median(p.map((z) => z[area].rmse)),
          nrmse: median(p.map((z) => z[area].nrmse)),
          bias: average(p.map((z) => z[area].bias)),
        }))
        const last = rows.at(-1)
        const pass =
          last.nrmse <= statistics.maxNRMSE &&
          Math.abs(last.bias) <= statistics.maxAbsRelativeBias &&
          last.rmse < rows[0].rmse
        assert.equal(pass, shot.summary[area].pass)
        if (mode === 'grouped') assert(pass)
        result[mode][name + '.' + area] = { rows, pass }
      }
    }
  }
  return result
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(verifyRadiance(), null, 2))
