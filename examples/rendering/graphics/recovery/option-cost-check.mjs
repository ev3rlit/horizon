// Independent replay. Check the visible run's state and every submission,
// including the six excluded sky frames and the first draw at each station.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { near, quantiles } from '../verify/clock.mjs'
import { sha } from '../verify/records.mjs'
import { inspectClock } from './qualification.mjs'

const directory = 'docs/features/graphics/v1/measurements/recovery/'
const timer = '716c00532cb4d21682d3503a72d31e7f142a780b'
const plans = {
  skyCosts: ['sky', 'skyLimited'],
  stoneCosts: ['survey', 'projected'],
}
const profiles = { webgpu: 'review', webgl2: 'staged' }
const visits = '1A 1B 2B 2A 3A 3B 4B 4A 5A 5B AB-A AB-B BA-B BA-A'.split(' ')
const pathOf = (stage, api) => directory + stage + '-' + api + '.json.gz'
const load = (stage, api) => JSON.parse(gunzipSync(readFileSync(pathOf(stage, api))))

function collect(stage, api) {
  const dir = 'artifacts/graphics-v1-04/' + profiles[api] + '/validation/' + api + '/' + stage + '/'
  assert.deepEqual(readdirSync(dir).sort(), visits.map((v) => v + '.json').sort())
  return visits.map((v) => JSON.parse(readFileSync(dir + v + '.json')))
}

export function checkOptionInterval(api, sky, index, interval) {
  const { submitMs, idleMs, timing: t } = interval
  assert(Number.isFinite(idleMs) && idleMs > 0 && submitMs >= 0 && submitMs <= idleMs)
  inspectClock(t, idleMs, index + 1, api)
  const gl = api === 'webgl2'
  if (!gl && t.gpu === null) {
    assert.deepEqual(t.passes, [])
    return
  }
  const labels = gl ? t.batches.flatMap((b) => b.labels) : t.passes.map((p) => p.label)
  assert(!labels.some((v) => v.endsWith(' read')))
  assert.equal(labels.at(-1), 'present')
  for (const label of [
    'geometry.draw',
    'lighting.direct',
    'present',
    ...(sky
      ? [
          'atmosphere.aerialPrefixes',
          'cloud.trace',
          'volume.march',
          'temporal.prepare',
          'temporal.accumulate',
          'temporal.sharpen',
          'toneMapping',
        ]
      : ['terrain.draw', 'resolve.bilinear', 'toneMapping.simple']),
  ])
    assert.equal(labels.filter((v) => v === label).length, 1, label)
  if (sky) {
    assert.equal(labels.filter((v) => v === 'atmosphere.aerial').length, gl ? 32 : 1)
    assert.deepEqual(labels.slice(-5), [
      'temporal.prepare',
      'temporal.accumulate',
      'temporal.sharpen',
      'toneMapping',
      'present',
    ])
  }
  for (const p of t.passes) {
    if (p.milliseconds === null) {
      assert(
        ['geometry.emission', 'shadow.cascade0.still.masked', 'shadow.cascade1.still.masked'].includes(
          p.label,
        ),
        p.label,
      )
      assert.deepEqual([p.begin, p.end], [0, 0])
    } else {
      assert(p.end > p.begin)
      near(p.end - p.begin, p.milliseconds, p.label)
    }
  }
}

export function optionStats(sky, intervals) {
  assert.equal(intervals.length, sky ? 54 : 10)
  const group = (xs, min) => {
    const gpu = quantiles(xs.map((x) => x.timing.gpu).filter((n) => n !== null))
    assert(gpu.n >= min, 'Missing time in one window')
    const idle = quantiles(xs.map((x) => x.idleMs))
    return { valid: gpu.n, gpu50: gpu.p50, gpu95: gpu.p95, idle50: idle.p50, idle95: idle.p95 }
  }
  if (sky)
    return {
      before: group(intervals.slice(6, 30), 23),
      after: group(intervals.slice(30), 23),
      all: group(intervals.slice(6), 46),
    }
  return {
    cut: group(
      intervals.filter((_, i) => i % 2 === 0),
      5,
    ),
    stable: group(
      intervals.filter((_, i) => i % 2 === 1),
      5,
    ),
  }
}

const bounds = (values) => {
  const { min, p50, max } = quantiles(values)
  return { min, median: p50, max, values }
}
export function optionCosts(api, stage, sessions = load(stage, api)) {
  const sky = stage === 'skyCosts'
  const [a, b] = plans[stage].map((name) => {
    const record = load(name, api)
    return sky ? record : record.stones
  })
  const input = sha(
    readFileSync('examples/rendering/graphics/recovery/' + (sky ? 'sky' : 'survey') + '.ts'),
  )
  assert.deepEqual(
    sessions.map((s) => s.data.visit),
    visits,
  )
  assert.notEqual(a.id, b.id)
  const ids = new Set([a.id, b.id])
  const scripts = { A: new Set(), B: new Set() }
  const missing = []
  let last = Math.max(Date.parse(a.environment.finished), Date.parse(b.environment.finished))
  const stats = sessions.map((s, i) => {
    const key = visits[i].at(-1)
    const ref = key === 'A' ? a : b
    assert(s.id && !ids.has(s.id))
    ids.add(s.id)
    assert(Date.parse(s.started) >= last)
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
        s.data.scene,
      ],
      [
        api,
        profiles[api],
        api === 'webgpu' ? 0 : 8,
        320,
        180,
        input,
        timer,
        ref.build.revision,
        ref.build.version,
        ref.id,
        sky ? 'sky' : 'stones',
      ],
    )
    assert.equal(ref.input, input)
    assert.equal(s.head, '8ac19d0ed8db77ba678d58c19b4a8b14e4e35ab2')
    assert.match(s.build.script, /^[a-f0-9]{64}$/)
    scripts[key].add(s.build.script)
    assert.deepEqual(
      [s.browser, s.gpu.adapter, s.gpu.timer, s.flags],
      [ref.browser, ref.gpu.adapter, true, ref.flags],
    )
    for (const state of [s.stats, s.data.released]) {
      assert.deepEqual([state.buffers, state.textures], [0, 0])
      if (api === 'webgpu') assert.equal(state.submissions, sky ? 54 : 10)
    }
    const intervals = []
    assert.equal(s.data.rows.length, sky ? 54 : 5)
    for (const [seq, row] of s.data.rows.entries()) {
      const { intervals: periods, ...actual } = row
      const { captures, rgb, digest, ...expected } = ref.data.rows[seq]
      assert.equal(actual.seq, seq)
      assert.deepEqual(actual, expected)
      assert.equal(periods.length, sky ? 1 : 2)
      for (const v of periods) {
        checkOptionInterval(api, sky, intervals.length, v)
        if (v.timing.gpu === null)
          missing.push({
            visit: visits[i],
            seq,
            reason: v.timing.missing,
            idleMs: v.idleMs,
            rawQueryMs: v.timing.rawQueryMs ?? null,
          })
        intervals.push(v)
      }
    }
    return optionStats(sky, intervals)
  })
  assert.equal(scripts.A.size, 1)
  assert.equal(scripts.B.size, 1)
  assert.notDeepEqual(scripts.A, scripts.B)
  const series = ['A', 'B'].map((name) => {
    const runs = stats.slice(0, 10).filter((_, i) => visits[i].endsWith(name))
    assert.equal(runs.length, 5)
    const windows = {}
    for (const window of Object.keys(runs[0])) {
      const entries = runs.map((r) => r[window])
      windows[window] = { valid: entries.reduce((n, x) => n + x.valid, 0) }
      for (const k of ['gpu50', 'gpu95', 'idle50', 'idle95'])
        windows[window][k] = bounds(entries.map((x) => x[k]))
    }
    return { name, ...windows }
  })
  const focus = sky ? 'after' : 'stable'
  const orders = [
    [10, 11],
    [13, 12],
  ].map(([i, j]) => {
    const base = stats[i][focus],
      treatment = stats[j][focus]
    return {
      base,
      treatment,
      idle50: treatment.idle50 / base.idle50,
      idle95: treatment.idle95 / base.idle95,
    }
  })
  return { series, orders, missing }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = process.argv.includes('--archive')
  const local = archive || process.argv.includes('--local')
  const out = {}
  for (const stage of Object.keys(plans)) {
    if (process.argv.some((v) => Object.hasOwn(plans, v)) && !process.argv.includes(stage)) continue
    out[stage] = {}
    for (const api of Object.keys(profiles)) {
      if (process.argv.some((v) => Object.hasOwn(profiles, v)) && !process.argv.includes(api)) continue
      const records = local ? collect(stage, api) : load(stage, api)
      out[stage][api] = optionCosts(api, stage, records)
      if (archive)
        writeFileSync(pathOf(stage, api), gzipSync(JSON.stringify(records), { level: 9 }), {
          flag: 'wx',
        })
      if (local) assert.deepEqual(records, load(stage, api))
    }
  }
  console.log(JSON.stringify(out, null, 2))
}
