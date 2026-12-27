import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { elapsed, near, quantiles } from '../verify/clock.mjs'
import { sha, inputHash } from '../verify/records.mjs'

const root = 'artifacts/graphics-v1-04/'
const docs = 'docs/features/graphics/v1/measurements/recovery/'
const names = [
  'field',
  'sky',
  'cells',
  'visibility',
  'first',
  'short',
  'half-1',
  'half-2',
  'base-1',
  'base-2',
]
const routes = [
  ['webgpu', 'review/', ''],
  ['webgl2', 'staged/', 'commands/'],
]
function collect() {
  const result = {}
  for (const [api, driver, previous] of routes) {
    const path = (profile, name) => root + profile + 'gates/' + api + '/' + name + '.json'
    const data = {}
    for (const name of names) {
      const record = JSON.parse(readFileSync(path(driver, name)))
      const rows = record.data.rounds?.at(-1).sequence
      if (rows) {
        const baseline = JSON.parse(readFileSync(path(previous, name)))
        assert.equal(baseline.browser, record.browser)
        assert.equal(baseline.input, record.input)
        assert.deepEqual(baseline.gpu.adapter, record.gpu.adapter)
        record.previous = baseline.id
        record.frames = rows.map(({ seq }) => {
          const bytes = (p) => gunzipSync(readFileSync(path(p, name) + '.frames/' + seq + '.gz'))
          const before = bytes(previous),
            after = bytes(driver)
          assert.equal(after.length, record.width * record.height * 4)
          assert(before.equals(after), 'display bytes differ on ' + api + ' ' + name + ' ' + seq)
          return [sha(before), sha(after)]
        })
      }
      data[name] = record
    }
    result[api] = data
  }
  return result
}

function checkGrid(sample, size, at, tolerance) {
  const { width, height, channels, values } = sample.raw
  assert.deepEqual([width, height, channels, values.length], [size, size, 4, size * size * 4])
  let max = 0
  for (let i = 0; i < size * size; i++) {
    const expected = at(i % size, Math.floor(i / size))
    for (let c = 0; c < 4; c++) max = Math.max(max, Math.abs(values[4 * i + c] - expected[c]))
  }
  assert(max <= tolerance, 'unexpected RGBA')
  near(sample.error, max, 'pixel error')
  return max
}
export function inspectProbes(records) {
  const field = records.field.data.values
  assert.deepEqual(
    field.map((v) => v.cpu),
    [0.2, 0.8],
  )
  const fieldError = Math.max(...field.map((v) => checkGrid(v.pixels, 4, () => [v.cpu, 0, 0, 1], 1e-6)))
  const { evaluations, frames } = records.sky.data.values
  assert.equal(evaluations, 61)
  assert.deepEqual(
    frames.map((v) => v.completed),
    [1, 1, 1, 1, 5, 5],
  )
  const wet = (x, y) => [0.2, 0.4, 0.6, 0.8][(x % 2) + (y % 2) * 2]
  let soilError = 0,
    colorError = 0
  frames.forEach(({ seq, outputs, part }, i) => {
    assert.deepEqual([seq, outputs.length, part], [i, 2, [0, 1, 2, 3, 0, 1][i]])
    for (const { soil, color } of outputs) {
      soilError = Math.max(
        soilError,
        checkGrid(soil, 2, (x, y) => [wet(x, y), 0, 0, 1], 1e-6),
      )
      colorError = Math.max(
        colorError,
        checkGrid(
          color,
          16,
          (x, y) => [0.22, 0.5, 0.9 + (seq >= 4 ? 0.0025 : 0), 1].map((v) => v * (1 - 0.5 * wet(x, y))),
          1 / 255,
        ),
      )
    }
  })
  const { flat, corner, empty, unoccluded, occluded } = records.visibility.data.values
  assert.equal(flat[3], 1)
  assert.equal(empty[3], 1)
  assert(corner[3] > 0 && corner[3] < 0.99 && corner[0] < flat[0])
  assert.deepEqual([...unoccluded.slice(0, 2), ...occluded.slice(0, 2)], [40, 50, 10, 12.5])
  for (const key of ['nearest', 'next', 'edge']) {
    const { actual, expected } = records.cells.data.values[key]
    assert.equal(actual.length, 16)
    for (const [i, row] of actual.entries()) {
      assert.equal(row.length, 4)
      assert(row.every((v, j) => Math.abs(v - expected[i][j]) <= 1e-5))
    }
  }
  return { fieldError, soilError, colorError, checkedChannels: 32 * 4 + 12 * (16 + 1024) }
}

export function inspectClock(t, idle, seq, api) {
  assert.deepEqual(t.submissions, [seq])
  if (api === 'webgl2') {
    assert.equal(t.passes.length, 0)
    assert(t.batches.length > 0)
    let total = 0
    t.batches.forEach(({ labels, issueMs, signalMs }, i) => {
      assert(
        labels.length > 0 && labels.length <= 8 && (labels.length === 8 || i === t.batches.length - 1),
      )
      assert(Number.isFinite(issueMs) && issueMs >= 0 && Number.isFinite(signalMs) && signalMs >= 0)
      total += issueMs + signalMs
    })
    const labels = t.batches.flatMap((x) => x.labels)
    assert.equal(labels.at(-1), 'present')
    assert.equal(labels.filter((l) => l === 'present').length, 1)
    assert(!labels.some((l) => l.endsWith(' read')))
    assert(total <= idle + 0.01, 'fences outside frame')
    if (t.gpu !== null) assert.equal(t.gpu, t.rawQueryMs)
    else if (t.missing === 'range') assert(t.rawQueryMs > idle + 0.35)
  } else if (t.gpu !== null) {
    const spans = t.passes
      .filter((p) => p.milliseconds !== null)
      .map((p) => [Math.round(p.begin * 1e6), Math.round(p.end * 1e6)])
    near(elapsed(spans), t.gpu, 'whole submission')
  }
  if (t.gpu === null) assert(t.missing)
  else assert(t.missing === null && t.gpu > 0 && t.gpu <= idle + 0.35)
}
export function inspectGates(all) {
  const result = {},
    ids = new Set()
  for (const [api, driver] of routes) {
    const records = all[api],
      days = {}
    let identical = 0
    for (const name of names) {
      const s = records[name]
      assert(s && !ids.has(s.id) && s.id && s.data.pass)
      ids.add(s.id)
      assert.deepEqual(
        [s.api, s.input, s.driver, s.gpu.timer, s.gpu.adapter.fallback, s.browser, s.gpu.dpr],
        [api, inputHash, driver.slice(0, -1), true, false, records.field.browser, 1],
      )
      assert.deepEqual(s.gpu.adapter, records.field.gpu.adapter)
      assert.deepEqual(s.build, records.field.build)
      assert.equal(s.stats.textures + s.stats.buffers, 0)
      assert.deepEqual(s.gpu.viewport, [s.width, s.height])
      assert.equal(s.height, name.startsWith('half-') ? 90 : 180)
      const rounds = s.data.rounds
      if (!rounds) {
        assert(names.indexOf(name) < 4)
        continue
      }
      const n = name === 'first' ? 1 : name === 'short' ? 5 : 31
      assert.deepEqual(
        rounds.map((r) => r.role),
        n === 31 ? ['warmup', 'cost', 'cost', 'cost', 'cost', 'capture'] : ['capture'],
      )
      assert(s.previous && s.id !== s.previous)
      assert.equal(s.frames.length, n)
      for (const [a, b] of s.frames) {
        assert(a === b && /^[0-9a-f]{64}$/.test(a))
        identical++
      }
      const rows = []
      for (const [k, { role, sequence }] of rounds.entries()) {
        assert.equal(sequence.length, n)
        sequence.forEach((r, i) => {
          assert.deepEqual([r.seq, r.revision], [i, 2 * i + 1])
          if (role === 'capture') assert.equal(r.timing, null)
          else {
            inspectClock(r.timing, r.idleMs, k * 31 + i + 1, api)
            if (role === 'cost' && i > 0) rows.push(r)
          }
        })
      }
      if (n !== 31) continue
      const valid = rows.filter((r) => r.timing.gpu !== null)
      assert.equal(rows.length, 120)
      assert.equal(valid.length, s.data.valid)
      assert(valid.length >= 114)
      const q = (fn) => quantiles(valid.map(fn))
      days[name] = {
        valid: valid.length,
        gpu: q((r) => r.timing.gpu),
        idle: q((r) => r.idleMs),
        ratio: q((r) => r.timing.gpu / r.idleMs),
      }
    }
    result[api] = { ...inspectProbes(records), identical, days }
  }
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = docs + 'qualification.json.gz'
  const create = process.argv.includes('--archive')
  const raw =
    create || process.argv.includes('--local') ? collect() : JSON.parse(gunzipSync(readFileSync(file)))
  const summary = inspectGates(raw)
  if (create) writeFileSync(file, gzipSync(JSON.stringify(raw), { level: 9 }), { flag: 'wx' })
  if (process.argv.includes('--local')) assert.deepEqual(raw, JSON.parse(gunzipSync(readFileSync(file))))
  console.log(JSON.stringify(summary, null, 2))
}
