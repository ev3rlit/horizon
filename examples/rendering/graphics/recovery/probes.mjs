import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { sha } from '../verify/records.mjs'
import { halfIndex, plane, unpack } from './pixels.mjs'
import { readers } from './road.mjs'
import { checkFilter, inspectSurvey } from './survey-check.mjs'

const terrain = ['plain', 'stones', 'mixed', 'reverse', 'dim']
const suites = { survey: terrain, projected: terrain, air: ['airFull', 'airPrefix'] }
const docs = 'docs/features/graphics/v1/measurements/recovery/'
const drivers = { webgpu: 'review', webgl2: 'staged' }
const revision = 'df3073bf77a80f2ca171c89cac4718fdf067a6c4'
const read = (path) => JSON.parse(gunzipSync(readFileSync(path)))

export function inspectAir({ airFull, airPrefix }) {
  const a = airFull.data.rows,
    b = airPrefix.data.rows
  assert.equal(a.length, 41)
  assert.equal(b.length, a.length)
  const snapshots = new Set([0, 7, 12, 23, 31, 40])
  const stats = Object.fromEntries(
    ['volume', 'lighting.shadow', 'scene.resolved', 'display.color'].map((k) => [
      k,
      { samples: 0, different: 0, max: 0 },
    ]),
  )
  let blend = 0
  const rounding = { maxSteps: 0, channels: [0, 0, 0, 0], worst: null }
  const fingerprints = new Set()
  for (const [i, r] of a.entries()) {
    const s = b[i]
    assert.equal(r.seq, i)
    assert.equal(s.seq, i)
    readers(r, false)
    readers(s, true)
    assert.deepEqual(s.cycles, r.cycles)
    assert.deepEqual(s.light, r.light)
    assert.equal(s.bytes - r.bytes, 224 * 1024)
    if (r.light[0] !== r.light[1] && r.light[2] > 0 && r.light[2] < 1) blend++
    assert(r.cycles.reduce((total, v) => total + v.charged, 0) <= 3)
    const before = unpack(r.captures),
      after = unpack(s.captures)
    if (!snapshots.has(i)) {
      assert.deepEqual([before, after], [{}, {}])
      continue
    }
    assert.equal(Object.keys(before).length, 35)
    assert.equal(Object.keys(after).length, 37)
    fingerprints.add(sha(JSON.stringify(before)))
    function compare(id, width, height, group = id) {
      const x = plane(before[id], width, height, 4),
        y = plane(after[id], width, height, 4)
      const record = stats[group]
      record.samples += x.length
      for (let j = 0; j < x.length; j++) {
        if (group === 'volume') {
          assert(x[j] >= 0 && y[j] >= 0)
          if (j % 4 === 3) assert(x[j] <= 1 && y[j] <= 1)
        }
        if (x[j] !== y[j]) {
          record.different++
          if (group === 'volume') {
            rounding.channels[j % 4]++
            const gap = Math.abs(halfIndex(x[j]) - halfIndex(y[j]))
            rounding.maxSteps = Math.max(rounding.maxSteps, gap)
            if (Math.abs(x[j] - y[j]) > record.max)
              rounding.worst = {
                seq: i,
                id,
                texel: Math.floor(j / 4),
                channel: j % 4,
                before: x[j],
                after: y[j],
              }
          }
          record.max = Math.max(record.max, Math.abs(x[j] - y[j]))
        }
      }
    }
    for (let layer = 0; layer < 32; layer++) compare('slice' + layer, 32, 32, 'volume')
    for (const id of ['scene.resolved', 'lighting.shadow', 'display.color']) compare(id, 160, 90)
    const light = plane(after['atmosphere.partialLight'], 32, 224, 4)
    const through = plane(after['atmosphere.partialThrough'], 32, 224, 4)
    assert(light.some((v) => v > 0) && through.some((v) => v > 0 && v < 1))
    for (let j = 0; j < light.length; j++) {
      assert(light[j] >= 0 && through[j] >= 0 && through[j] <= 1)
      if (j < 32 * 32 * 4) continue
      const previous = j - 32 * 32 * 4
      assert(light[j] >= light[previous])
      assert(through[j] <= through[previous])
    }
  }
  assert(blend > 0 && fingerprints.size > 1)
  return { blend, states: fingerprints.size, stats, rounding }
}
function collect(api, job) {
  const base =
    'artifacts/graphics-v1-04/' +
    drivers[api] +
    '/validation/' +
    api +
    (job === 'projected' ? '/projected/' : '/')
  return Object.fromEntries(
    suites[job].map((mode) => [mode, JSON.parse(readFileSync(base + mode + '.json'))]),
  )
}

export function inspect(api, job, records) {
  const gate = read(docs + 'qualification.json.gz')[api].field
  const projected = job === 'projected'
  const input = sha(
    readFileSync('examples/rendering/graphics/recovery/' + (projected ? 'survey' : job) + '.ts'),
  )
  const seen = new Set()
  let bundle
  for (const mode of suites[job]) {
    const s = records[mode]
    assert(s.id && !seen.has(s.id))
    seen.add(s.id)
    const h = job === 'air' ? 90 : 180
    assert.deepEqual(
      [s.api, s.driver, s.width, s.height, s.browser, s.data.mode, s.input],
      [api, drivers[api], (h * 16) / 9, h, gate.browser, mode, input],
    )
    assert.equal(s.build.revision, projected ? 'eb145fed48d50811c02b3a2059417f444ad23549' : revision)
    assert.equal(s.build.version, projected ? 'projected' : 'baseline')
    bundle ??= s.build.script
    assert.equal(s.build.script, bundle)
    assert.deepEqual(s.gpu.adapter, gate.gpu.adapter)
    for (const v of [s.stats, s.data.released]) assert.equal(v.buffers + v.textures, 0)
  }
  if (job === 'air') return inspectAir(records)
  const result = inspectSurvey(records)
  if (projected) {
    const baseline = read(docs + 'survey-' + api + '.json.gz')
    result.filter = checkFilter(baseline, records)
    for (const mode of terrain) {
      assert.notEqual(records[mode].id, baseline[mode].id)
      assert.notEqual(records[mode].build.script, baseline[mode].build.script)
    }
  }
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.argv.includes('--local'),
    archive = process.argv.includes('--archive')
  for (const api of Object.keys(drivers))
    for (const job of Object.keys(suites)) {
      if (process.argv.some((v) => Object.hasOwn(drivers, v)) && !process.argv.includes(api)) continue
      if (process.argv.some((v) => Object.hasOwn(suites, v)) && !process.argv.includes(job)) continue
      const file = docs + job + '-' + api + '.json.gz'
      const records = local || archive ? collect(api, job) : read(file)
      const result = inspect(api, job, records)
      if (archive) writeFileSync(file, gzipSync(JSON.stringify(records), { level: 9 }), { flag: 'wx' })
      if (local) assert.deepEqual(records, read(file))
      console.log(JSON.stringify({ api, job, ...result }, null, 2))
      if (result.filter && !result.filter.pass) {
        console.error(api, job, 'filter display error')
        process.exitCode = 1
      }
      if (result.order && !result.order.exact) {
        console.error(api, job, 'opaque order differs')
        process.exitCode = 1
      }
    }
}
