// Audit one composed view. No import from the scene, policy or shader implementation.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sha } from '../verify/records.mjs'
import { checkCycles } from './approach-check.mjs'
import { within } from './pixels.mjs'
import { inspectClock } from './qualification.mjs'
import { readers } from './road.mjs'

const dir = 'docs/features/graphics/v1/measurements/recovery/'
const get = (file) => JSON.parse(gunzipSync(readFileSync(dir + file + '.json.gz')))
const drivers = { webgpu: 'review', webgl2: 'staged' }
const plans = { webgpu: '0o2m4acmr2l1trfqrit0g0', webgl2: '05hkmslpd201sc51bxo7bj' }
const levels = [
  [1, 1],
  [2, 3],
  [10, 17],
  [1, 2],
]
const shifts = ['down', 'up']
const post = [
  'temporal.prepare',
  'temporal.accumulate',
  'temporal.sharpen',
  'motionBlur.velocity',
  'motionBlur.tiles',
  'motionBlur.reach',
  'motionBlur.apply',
  'probe.frame',
  'toneMapping',
]
const required = [
  'geometry.draw',
  'marker.hit',
  'terrain.draw',
  'atmosphere.aerialPrefixes',
  'cloud.trace',
  'lighting.occlusion',
  'lighting.direct',
  'volume.march',
  ...post,
]
const raw = (api, shift) =>
  JSON.parse(
    readFileSync(
      'artifacts/graphics-v1-04/' + drivers[api] + '/validation/' + api + '/combined/' + shift + '.json',
    ),
  )
export function loadRide(api, local = false) {
  const result = get('combined-' + api)
  if (local) for (const shift of shifts) assert.deepEqual(result[shift], raw(api, shift))
  return result
}

function jitter(seq, height, base) {
  let n = 1 + (seq % Math.floor(8 * (180 / height) ** 2))
  let v = -0.5
  for (let f = 1 / base; n; n = Math.floor(n / base), f /= base) v += (n % base) * f
  return v
}
export function examinePlanes(r) {
  const {
    seq,
    z,
    inner: [w, h],
    capture: { flags, points, peak, channels },
  } = r
  const cut = seq === 0 || seq === 18
  assert.equal(flags.length, 8)
  assert.deepEqual(flags.slice(0, 3), cut ? [0, 0, 0] : [1, 1, 1])
  within(flags[3], cut ? 0 : 1 / 60, 1e-7, 'frame delta')
  within(flags[4] * w, jitter(seq, h, 2), 1e-6, 'jitter x')
  within(flags[5] * h, jitter(seq, h, 3), 1e-6, 'jitter y')
  within(flags[6], 0.04, 1e-7, 'near')
  assert.equal(flags[7], 1)
  assert(cut ? peak === 0 : peak > 0 && peak <= 9.01)
  assert.deepEqual(Object.keys(channels), ['temporal.color', 'temporal.surface', 'scene.resolved'])
  for (const values of Object.values(channels))
    assert(values.length === 4 && values.every(Number.isFinite))
  assert(
    channels['temporal.color'][0] > 0 &&
      channels['temporal.surface'][0] > 0 &&
      channels['scene.resolved'][0] > 0,
  )
  assert.equal(points.length, 3)
  return points.map(({ x, y, depth, normal, albedo }, i) => {
    const dx = [-1.25, 1.25, 0][i]
    const at = Math.floor(w * (0.5 + dx / (2 * (80 + z) * Math.tan(Math.PI / 6) * (16 / 9))))
    assert.deepEqual([x, y], [at, Math.floor(h * (i === 2 ? 0.8 : 0.5))])
    assert(normal.length === 4 && albedo.length === 4 && [...normal, ...albedo].every(Number.isFinite))
    assert.equal(albedo[3], 1)
    if (i < 2) {
      const metal = i ? 0.125 : 0.625,
        rough = i ? 0.5 : 0.32
      within(normal[3], metal, 0.001, 'metallic')
      within(normal[2], rough, 0.001, 'roughness')
      const color = i ? [0.65, 0.235, 0.012] : [0.09, 0.32, 0.52]
      color.forEach((v, j) => within(albedo[j], v, 0.004, 'target albedo'))
    } else {
      assert.deepEqual(normal.slice(0, 2), [0, 1])
      assert(normal[2] > 0 && normal[2] <= 1 && normal[3] === 0)
    }
    assert(depth > 0 && depth <= 1)
    const distance = 0.04 / depth
    const dy = (2 * ((y + 0.5) / h - flags[5]) - 1) * Math.tan(Math.PI / 6)
    const mm = 1000 * Math.abs(i === 2 ? 1.6 - distance * dy : distance - (80 + z))
    assert(mm <= 1, 'depth error (mm) ' + mm)
    return mm
  })
}

export function timeline(s, api, shift) {
  const rows = s.data.rows
  const down = shift === 'down',
    initial = down ? 0 : 3,
    targetMs = down ? 0.01 : 500
  assert.equal(rows.length, down ? 48 : 96)
  let level = initial,
    age = 0,
    high = 0,
    low = 0,
    valid = 0
  const moves = [],
    maxMm = [0, 0, 0]
  for (const [seq, r] of rows.entries()) {
    const { timing: t, ticket, decision, reads, cycles, ran, inner, output } = r
    const scale = levels[level],
      cut = seq === 0 || seq === 18
    const change = seq > 0 && level !== rows[seq - 1].ticket.level
    const z = -44 - seq * 0.25 - (seq >= 18 ? 6 : 0)
    assert.deepEqual([r.seq, r.z, r.center, r.revision, r.hash], [seq, z, z, seq + 2, plans[api]])
    assert.deepEqual(r.policy, { initial, targetMs, deviceGeneration: 1 })
    assert.deepEqual(output, [320, 180])
    assert.deepEqual(
      inner,
      output.map((n) => Math.ceil((n * scale[0]) / scale[1])),
    )
    assert.deepEqual(ticket, {
      continuity: seq === 18 ? 'cameraCut' : 'continuous',
      view: 'ride',
      seq,
      time: seq / 60,
      scale,
      level,
      cut,
      delta: cut ? 0 : seq / 60 - (seq - 1) / 60,
      storage: cut ? 'reset' : change ? 'revalidate' : 'keep',
      deviceGeneration: 1,
      submission: 1 + 10 * seq,
      frame: seq,
    })
    if (change) moves.push({ seq, level, inner })
    // Nine readbacks between successive frames have their own submissions.
    inspectClock(t, r.idleMs, ticket.submission, api)
    for (const id of [...required, 'present.show'])
      assert.equal(ran.filter((v) => v === id).length, 1, id)
    checkCycles(cycles, seq, rows[seq - 1]?.cycles)
    const { copy, next, mix, revision } = reads[0]
    assert(mix >= 0 && mix <= 1 && revision > 0)
    readers({ shadowReads: reads, light: [copy, next, mix, revision] }, true)
    if (seq === 24) assert(revision > rows[23].reads[0].revision)
    examinePlanes(r).forEach((mm, i) => (maxMm[i] = Math.max(maxMm[i], mm)))
    const rgb = Buffer.from(r.capture.rgb, 'base64')
    assert.equal(rgb.length, 320 * 180 * 3)
    assert.equal(sha(rgb), r.digest)
    let reason = 'hold'
    if (t.gpu === null) {
      reason = 'missing'
      low = high = 0
    } else {
      const labels = api === 'webgpu' ? t.passes.map((p) => p.label) : t.batches.flatMap((b) => b.labels)
      assert(!labels.some((v) => v.endsWith(' read')))
      for (const id of [...required, 'present'])
        assert.equal(labels.filter((x) => x === id).length, 1, id)
      assert.deepEqual(labels.slice(-10), [...post, 'present'])
      valid++
      age++
      high = t.gpu > 1.05 * targetMs ? high + 1 : 0
      low = t.gpu < 0.8 * targetMs ? low + 1 : 0
      if (age >= 12 && ((high >= 3 && level < 3) || (low >= 30 && level > 0))) {
        reason = high >= 3 ? 'over' : 'spare'
        level += high >= 3 ? 1 : -1
        high = low = age = 0
      }
    }
    assert.deepEqual(decision, { reason, next: { level, high, low, sinceSwitch: age, lastSeq: seq } })
  }
  assert(valid >= 0.95 * rows.length)
  assert.deepEqual(
    moves.map((v) => v.level),
    down ? [1, 2, 3] : [2, 1, 0],
  )
  return { frames: rows.length, valid, moves, maxMm }
}

export function compareScreens(a, b) {
  assert.equal(a.length, b.length)
  const hist = new Array(256).fill(0)
  let worst = { error: -1 },
    worst99 = 0
  for (const [seq, r] of a.entries()) {
    const other = b[seq]
    for (const key of ['seq', 'inner', 'ticket', 'cycles', 'reads'])
      assert.deepEqual(r[key], other[key], key)
    assert.deepEqual(r.capture.flags, other.capture.flags)
    const x = Buffer.from(r.capture.rgb, 'base64'),
      y = Buffer.from(other.capture.rgb, 'base64')
    assert.equal(x.length, 320 * 180 * 3)
    assert.equal(x.length, y.length)
    const frame = new Array(256).fill(0)
    for (let j = 0; j < x.length; j++) {
      const error = Math.abs(x[j] - y[j])
      frame[error]++
      hist[error]++
      if (error > worst.error)
        worst = {
          error,
          seq,
          x: Math.floor(j / 3) % 320,
          y: Math.floor(j / 960),
          channel: j % 3,
          webgpu: x[j],
          webgl2: y[j],
        }
    }
    let n = 0
    const p = frame.findIndex((v) => (n += v) >= x.length * 0.99)
    assert(p >= 0 && p <= 1, 'RGB p99 of frame ' + seq + ' was ' + p)
    worst99 = Math.max(worst99, p)
  }
  return { worst99, worst, hist: hist.slice(0, worst.error + 1) }
}

export function combinedAudit(local = false, save = false) {
  const originals = get('qualification')
  const hash = sha(readFileSync('examples/rendering/graphics/recovery/combined.ts'))
  const records = {},
    seen = new Set(),
    result = {}
  for (const [api, driver] of Object.entries(drivers)) {
    const samples = save
      ? Object.fromEntries(shifts.map((shift) => [shift, raw(api, shift)]))
      : loadRide(api, local)
    records[api] = samples
    assert.deepEqual(Object.keys(samples), shifts)
    result[api] = {}
    for (const shift of shifts) {
      const s = samples[shift]
      const device = originals[api].field
      assert(s.id && !seen.has(s.id))
      seen.add(s.id)
      assert.deepEqual(
        [s.api, s.driver, s.browser, s.batchSize, s.input, s.width, s.height, s.data.shift],
        [api, driver, device.browser, api === 'webgl2' ? 8 : 0, hash, 320, 180, shift],
      )
      assert.equal(s.head, 'b288d9bff8901e026146a31e417be1a214834dc5')
      assert.deepEqual(s.build, {
        version: 'baseline',
        revision: '93222a41dfacaa93aa347fb995053612d5fe2f22',
        script: '70feb324769d301952d71c7fe37b707a29a1773f53013b209a7092c5dfeff883',
      })
      assert.deepEqual(s.gpu.adapter, device.gpu.adapter)
      assert(s.gpu.timer && !s.gpu.adapter.fallback && s.gpu.dpr === 1)
      for (const stats of [s.data.released, s.stats])
        assert.deepEqual([stats.buffers, stats.textures], [0, 0])
      result[api][shift] = timeline(s, api, shift)
    }
  }
  result.screens = {}
  for (const shift of shifts)
    result.screens[shift] = compareScreens(
      records.webgpu[shift].data.rows,
      records.webgl2[shift].data.rows,
    )
  if (save)
    for (const [api, data] of Object.entries(records)) {
      const file = dir + 'combined-' + api + '.json.gz'
      writeFileSync(file, gzipSync(JSON.stringify(data)), { flag: 'wx' })
    }
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(
    JSON.stringify(
      combinedAudit(process.argv.includes('--local'), process.argv.includes('--archive')),
      null,
      2,
    ),
  )
