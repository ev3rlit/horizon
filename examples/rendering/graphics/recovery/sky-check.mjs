// Compare a stationary sky with the acquired render-space input, in linear light.
// The moving, adaptive view is retained as a separate source of the symptom.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { sha } from '../verify/records.mjs'
import { quantiles } from '../verify/clock.mjs'
import { unpack, plane, rgb } from './pixels.mjs'
import { readers } from './road.mjs'
import { loadRide } from './combined-check.mjs'
import { checkCycles } from './approach-check.mjs'

const root = 'docs/features/graphics/v1/measurements/recovery/'
const read = (file) => JSON.parse(gunzipSync(readFileSync(root + file + '.json.gz')))
const drivers = { webgpu: 'review', webgl2: 'staged' }
const builds = {
  sky: '3b3c003c295f4ba39deb0111e583acae745038a1',
  skyGeometry: '2463bb6bd0882f821dd6c36990ac880c33de6792',
  skyLimited: 'eb060c3056cab27cf8429111d29860a69d84ca45',
}
const raw = (api, stage) =>
  JSON.parse(
    readFileSync(
      'artifacts/graphics-v1-04/' +
        drivers[api] +
        '/validation/' +
        api +
        '/stationary/' +
        stage +
        '.json',
    ),
  )
const pixel = (data, k) => (data[3 * k] + 2 * data[3 * k + 1] + data[3 * k + 2]) / 4
export function isolated(screen) {
  assert.equal(screen.length, 320 * 180 * 3)
  let count = 0,
    worst = { gap: 0 },
    sum = 0
  for (let y = 3; y < 45; y++)
    for (let x = 95; x < 225; x++) {
      const k = y * 320 + x,
        center = pixel(screen, k)
      const l = pixel(screen, k - 1),
        r = pixel(screen, k + 1),
        u = pixel(screen, k - 320),
        d = pixel(screen, k + 320)
      const gap = Math.max(center - Math.max(l, r, u, d), Math.min(l, r, u, d) - center)
      if (gap > 6) count++
      if (gap > worst.gap) worst = { gap, x, y, center, neighbours: [l, r, u, d] }
      sum += Math.abs(center - (l + r + u + d) / 4)
    }
  return { count, worst, meanResidual: sum / (130 * 42) }
}

function grid(seq, n) {
  let v = -0.5
  for (let i = 1 + (seq % (seq < 30 ? 32 : 23)), f = 1 / n; i; i = Math.floor(i / n), f /= n)
    v += (i % n) * f
  return v
}
const current = (row, x, y) => [
  ((x + 0.5) * row.inner[0]) / 320 + grid(row.seq, 2) - 0.5,
  ((y + 0.5) * row.inner[1]) / 180 + grid(row.seq, 3) - 0.5,
]
const dot = (pixels, i) => 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]
function sample(p, x, y) {
  const i = Math.floor(x),
    j = Math.floor(y)
  const at = (di, dj) => dot(p.data, 4 * ((j + dj - p.y) * p.width + (i + di - p.x)))
  const mix = (a, b, t) => a + (b - a) * t
  return mix(mix(at(0, 0), at(1, 0), x - i), mix(at(0, 1), at(1, 1), x - i), y - j)
}
const planes = [
  'scene.depth',
  'cloud.picture',
  'cloud.pictureDistance',
  'scene.color',
  'temporal.marks',
  'temporal.color',
  'temporal.surface',
  'scene.resolved',
]
export function openSky(api, stage, local = false) {
  const s = read(stage + '-' + api)
  if (local) assert.deepEqual(s, raw(api, stage))
  return s
}

function frame(row) {
  const {
    seq,
    inner: [w, h],
    rgb: bytes,
    captures,
  } = row
  const p = unpack(captures)
  assert.deepEqual(Object.keys(p), planes)
  for (const [i, id] of planes.entries()) {
    const [x, y, a, b] =
      i === 0 ? [0, 0, w, h] : i >= 5 ? [94, 2, 132, 44] : seq < 30 ? [44, 0, 72, 25] : [52, 0, 85, 29]
    const v = p[id]
    assert.deepEqual([v.x, v.y], [x, y])
    assert.match(v.hash, /^[a-f0-9]{64}$/)
    v.data = plane(v, a, b, i === 0 ? 1 : 4)
    delete v.floats
    if (id === 'scene.depth')
      assert.equal(sha(Buffer.from(v.data.buffer, v.data.byteOffset, v.data.byteLength)), v.hash)
  }
  assert.equal(row.digest, sha(Buffer.from(bytes, 'base64')))
  const screen = rgb(bytes, 320, 180)
  return { p, screen }
}

export function examineSky(s, api, stage) {
  const field = read('qualification')[api].field
  assert(s.id && s.gpu.timer && !s.gpu.adapter.fallback)
  assert.equal(s.build.revision, builds[stage])
  assert.match(s.build.script, /^[a-f0-9]{64}$/)
  assert.deepEqual(
    [
      s.api,
      s.driver,
      s.data.name,
      s.input,
      s.width,
      s.height,
      s.browser,
      s.gpu.adapter,
      s.data.rows.length,
    ],
    [
      api,
      drivers[api],
      stage,
      sha(readFileSync('examples/rendering/graphics/recovery/sky.ts')),
      320,
      180,
      field.browser,
      field.gpu.adapter,
      54,
    ],
  )
  for (const stats of [s.stats, s.data.released])
    assert.deepEqual([stats.buffers, stats.textures], [0, 0])
  let count = 0,
    peak = { gap: 0 },
    residual = 0
  const errors = [],
    values = [],
    details = []
  const rows = s.data.rows
  for (const [seq, r] of rows.entries()) {
    assert.deepEqual([r.seq, r.inner, r.output], [seq, seq < 30 ? [160, 90] : [189, 106], [320, 180]])
    const ids = [
      'cloud.trace',
      'cloud.picture',
      'cloud.composite',
      'temporal.prepare',
      'temporal.accumulate',
      'temporal.sharpen',
      'toneMapping',
      'present.show',
    ]
    assert.deepEqual(
      r.ran.filter((v) => ids.includes(v)),
      ids,
    )
    const { copy, next, mix, revision } = r.reads[0]
    readers({ shadowReads: r.reads, light: [copy, next, mix, revision] }, true)
    checkCycles(r.cycles, seq, rows[seq - 1]?.cycles, { terrain: false })
    const { p, screen } = frame(r)
    const result = isolated(screen)
    values.push(result.count)
    if ([28, 29, 30, 31, 47, 53].includes(seq)) {
      const [u, v] = current(r, 146, 4),
        i = 4 * ((4 - 2) * 132 + 146 - 94)
      const x = Math.round(u),
        y = Math.round(v)
      const near = (id, c) => p[id].data[4 * ((y - p[id].y) * p[id].width + x - p[id].x) + c]
      details.push({
        seq,
        currentGreen: near('scene.color', 1),
        freshLuma: sample(p['scene.color'], u, v),
        storedGreen: p['temporal.color'].data[i + 1],
        thin: near('temporal.marks', 0),
        kept: p['temporal.surface'].data[i + 1],
        drawn: near('cloud.pictureDistance', 2),
        display: pixel(screen, 4 * 320 + 146),
      })
    }
    if (seq < 30 || seq > 47) continue
    residual += result.meanResidual
    count += result.count
    if (result.worst.gap > peak.gap) peak = { ...result.worst, seq }
    for (let y = 3; y < 45; y++)
      for (let x = 95; x < 225; x++) {
        const [u, v] = current(r, x, y)
        const t = p['scene.color']
        const i = 4 * ((y - 2) * 132 + x - 94)
        assert(u >= t.x && u < t.x + t.width - 1 && v >= t.y && v < t.y + t.height - 1)
        const at = Math.floor(u) + Math.floor(v) * r.inner[0]
        for (const d of [0, 1, r.inner[0], r.inner[0] + 1])
          assert.equal(p['scene.depth'].data[at + d], 0)
        const light = sample(t, u, v)
        const error = Math.abs(light - dot(p['scene.resolved'].data, i))
        assert(Number.isFinite(error))
        errors.push(error)
      }
  }
  assert.equal(errors.length, 98280)
  return { count, peak, meanResidual: residual / 18, errors: quantiles(errors), values, details }
}

export function movingSky(api) {
  const stream = loadRide(api)
  return Object.fromEntries(
    [
      ['down', 24],
      ['up', 30],
    ].map(([shift, at]) => [
      shift,
      [at - 1, at].map((i) => isolated(Buffer.from(stream[shift].data.rows[i].capture.rgb, 'base64'))),
    ]),
  )
}
export function judgeSky(before, after, rgb) {
  const peaks = after.count <= before.count * 0.25 && after.peak.gap <= before.peak.gap * 0.75
  const light = after.errors.p95 <= before.errors.p95
  const image = rgb.mean <= 0.25 && rgb.p99 <= 1 && rgb.changedOpaque === 0 && rgb.opaque > 0
  return { peaks, light, image, pass: peaks && light && image }
}

function difference(original, changed) {
  assert.notEqual(changed.id, original.id)
  assert.notEqual(changed.build.script, original.build.script)
  const counts = new Array(256).fill(0)
  let sum = 0,
    opaque = 0,
    changedOpaque = 0
  for (const [i, r] of original.data.rows.entries()) {
    const other = changed.data.rows[i]
    for (const id of ['seq', 'inner', 'output', 'cycles', 'reads', 'ran'])
      assert.deepEqual(other[id], r[id])
    const a = frame(r),
      b = frame(other)
    const count = changed.data.name === 'skyLimited' ? 7 : 4
    for (const id of planes.slice(0, count)) {
      assert.equal(a.p[id].hash, b.p[id].hash, id)
      assert.deepEqual(a.p[id].data, b.p[id].data, id)
    }
    const depth = a.p['scene.depth'].data
    const [w, h] = r.inner,
      jx = grid(i, 2),
      jy = grid(i, 3)
    for (let y = 0; y < 180; y++)
      for (let x = 0; x < 320; x++) {
        const u = Math.min(w - 1, Math.max(0, Math.floor(((x + 0.5) * w) / 320 + jx)))
        const v = Math.min(h - 1, Math.max(0, Math.floor(((y + 0.5) * h) / 180 + jy)))
        const surface = depth[v * w + u] > 0
        let differs = false
        for (let k = (y * 320 + x) * 3, c = 0; c < 3; c++) {
          const d = Math.abs(a.screen[k + c] - b.screen[k + c])
          counts[d]++
          sum += d
          if (d) differs = true
        }
        if (surface) {
          opaque++
          if (differs) changedOpaque++
        }
      }
  }
  const n = 54 * 320 * 180 * 3
  assert.equal(
    counts.reduce((a, b) => a + b),
    n,
  )
  let total = 0
  const p99 = counts.findIndex((x) => (total += x) >= Math.ceil(n * 0.99))
  return {
    n,
    opaque,
    changedOpaque,
    p99,
    mean: sum / n,
    changed: n - counts[0],
    overOne: n - counts[0] - counts[1],
    max: counts.findLastIndex((x) => x > 0),
  }
}
export function inspectSky(api, stage, local = false, archive = false) {
  assert(Object.hasOwn(builds, stage))
  const s = archive ? raw(api, stage) : openSky(api, stage, local)
  const result = examineSky(s, api, stage)
  if (stage === 'sky') result.integrated = movingSky(api)
  else {
    const control = openSky(api, 'sky', local)
    const baseline = examineSky(control, api, 'sky')
    result.rgb = difference(control, s)
    result.verdict = judgeSky(baseline, result, result.rgb)
  }
  if (archive)
    writeFileSync(root + stage + '-' + api + '.json.gz', gzipSync(JSON.stringify(s)), { flag: 'wx' })
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stage = process.argv.slice(2).find((v) => !v.startsWith('--')) ?? 'sky'
  for (const api of Object.keys(drivers))
    console.log(
      JSON.stringify({
        api,
        ...inspectSky(api, stage, process.argv.includes('--local'), process.argv.includes('--archive')),
      }),
    )
}
