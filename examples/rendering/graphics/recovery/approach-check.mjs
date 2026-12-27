// Independent projection and colour analysis of the wet floor.
// No renderer internals, selected object pixels or road cost samples.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sha } from '../verify/records.mjs'
import { quantiles } from '../verify/clock.mjs'
import { readFrame } from '../verify/rgb.mjs'
import { unpack, plane } from './pixels.mjs'
import { readers } from './road.mjs'

const root = 'docs/features/graphics/v1/measurements/recovery/'
const read = (p) => JSON.parse(gunzipSync(readFileSync(p)))
const open = (version, api) => read(root + version + '-' + api + '.json.gz')
const drivers = { webgpu: 'review', webgl2: 'staged' }
const versions = {
  approach: '159a945b60f45c672d689d316d050abeafdfc16b',
  limited: 'f0f4a8237276f569521a3deedcf2b004c20260e0',
}
const directory = (version, api) =>
  'artifacts/graphics-v1-04/' + drivers[api] + '/validation/' + api + '/' + version + '/'
const names = ['full', 'coarse', 'reprojected']
// The graph exposes four static cycles as well as the four rolling ones.
// All eight are in execution.cycles even when a static cycle has no charge.
const cycleIds = [
  'terrain.slopes',
  'lighting.tables',
  'atmosphere.air',
  'atmosphere.sky',
  'cloud.noise',
  'cloud.shadow',
  'cloud.dome',
  'lighting.environment',
]
const rolling = new Set(['atmosphere.sky', 'cloud.shadow', 'cloud.dome', 'lighting.environment'])
export function checkCycles(cycles, seq, previous, { terrain = true } = {}) {
  assert.deepEqual(
    cycles.map(([id]) => id),
    terrain ? cycleIds : cycleIds.slice(1),
  )
  let total = 0
  for (const [i, [id, completed, charged]] of cycles.entries()) {
    assert(Number.isInteger(completed) && completed >= (previous?.[i][1] ?? 0) && completed <= seq)
    assert(Number.isInteger(charged) && charged >= 0)
    if (!rolling.has(id)) assert.equal(completed + charged, 0)
    else if (seq >= 48) assert(completed > 0)
    total += charged
  }
  assert(total <= 3)
}
const phases = ['initial', 'advance', 'brake', 'reverse', 'finish']
const phase = (i) => phases[i < 72 ? 0 : i < 104 ? 1 : i < 120 ? 2 : i < 152 ? 3 : 4]
const moving = (i) => (i >= 72 && i < 104) || (i >= 120 && i < 152)
const lens = (seq, base) => {
  let f = 1 / base,
    j = -0.5
  for (let n = (seq % 18) + 1; n > 0; n = Math.floor(n / base), f /= base) j += (n % base) * f
  return j
}
export function geometry(depth, w, h, seq, temporal) {
  const full = w === 320
  const [ox, oy, pw, ph] = full ? [136, 130, 48, 20] : [88, 83, 38, 20]
  assert.equal(depth.length, pw * ph)
  assert.equal(w, full ? 320 : 214)
  assert.equal(h, full ? 180 : 120)
  const jx = temporal ? lens(seq, 2) : 0,
    jy = temporal ? lens(seq, 3) : 0
  let worst = 0
  for (let y = 0; y < ph; y++) {
    const dy = (((oy + y + 0.5 - jy) * 2) / h - 1) / Math.sqrt(3)
    for (let x = 0; x < pw; x++) {
      const dz = 0.04 / depth[y * pw + x]
      const dx = ((((ox + x + 0.5 - jx) * 2) / w - 1) * 16) / 9 / Math.sqrt(3)
      assert(dz > 0 && dz < 6.5 && Math.abs(dx * dz) < 2.75)
      worst = Math.max(worst, Math.abs(1.35 - dz * dy))
    }
  }
  assert(worst <= 0.001, 'height error ' + worst)
  return worst
}

function split(key, p, small) {
  const [x, y, w, h] = small ? [88, 83, 38, 20] : [136, 130, 48, 20]
  assert.deepEqual([p.x, p.y], [x, y])
  return plane(p, w, h, key === 'scene.depth' ? 1 : 4)
}
const luma = (a, k) => a[4 * k] * 0.2126 + a[4 * k + 1] * 0.7152 + a[4 * k + 2] * 0.0722
export function sampleAt(x, y, seq, temporal) {
  const u = ((136 + x + 0.5) * 214) / 320 - 0.5 - 88 + (temporal ? lens(seq, 2) : 0)
  const v = ((130 + y + 0.5) * 120) / 180 - 0.5 - 83 + (temporal ? lens(seq, 3) : 0)
  const i = Math.floor(u),
    j = Math.floor(v)
  assert(i >= 0 && i < 37 && j >= 0 && j < 19)
  const k = j * 38 + i
  return { k, a: u - i, b: v - j, nearest: Math.round(v) * 38 + Math.round(u) }
}
const mix = (a, b, t) => a + (b - a) * t
const current = (p, { k, a, b }) =>
  mix(mix(luma(p, k), luma(p, k + 1), a), mix(luma(p, k + 38), luma(p, k + 39), a), b)
const measure = (a) => ({ ...quantiles(a), mean: a.reduce((s, v) => s + v, 0) / a.length })

function verify(api, version, records) {
  const device = read(root + 'qualification.json.gz')[api].field
  const hash = sha(readFileSync('examples/rendering/graphics/recovery/approach.ts'))
  const scripts = new Set(),
    seen = new Set()
  assert(Object.hasOwn(drivers, api) && Object.hasOwn(versions, version))
  const modes = version === 'approach' ? names : ['reprojected']
  assert.deepEqual(Object.keys(records), modes)
  for (const mode of modes) {
    const s = records[mode]
    assert(!seen.has(s.id) && s.id)
    seen.add(s.id)
    assert.match(s.build.script, /^[a-f0-9]{64}$/)
    scripts.add(s.build.script)
    assert.deepEqual(
      [
        s.api,
        s.driver,
        s.width,
        s.height,
        s.input,
        s.data.mode,
        s.data.rows.length,
        s.browser,
        s.build.revision,
      ],
      [api, drivers[api], 320, 180, hash, mode, 168, device.browser, versions[version]],
    )
    assert.deepEqual(s.gpu.adapter, device.gpu.adapter)
    for (const v of [s.stats, s.data.released]) assert.equal(v.buffers + v.textures, 0)
    for (const [seq, r] of s.data.rows.entries()) {
      const z =
        seq < 72
          ? -52
          : seq < 104
            ? -52 - (seq - 71) * 0.75
            : seq < 120
              ? -76
              : seq < 152
                ? -76 + (seq - 119) * 0.75
                : -52
      assert.deepEqual(
        [r.seq, r.z, r.output, r.inner, r.hash],
        [seq, z, [320, 180], mode === 'full' ? [320, 180] : [214, 120], s.data.rows[0].hash],
      )
      const { reads: shadowReads } = r
      const { copy, next, mix, revision } = shadowReads[0]
      readers({ shadowReads, light: [copy, next, mix, revision] }, true)
      checkCycles(r.cycles, seq, s.data.rows[seq - 1]?.cycles)
      if (seq < 48) {
        assert.equal(r.digest, null)
        assert.deepEqual(unpack(r.captures), {})
      } else assert.match(r.digest, /^[a-f0-9]{64}$/)
    }
  }
  assert.equal(scripts.size, 1)
}
function patches(s, seq) {
  const mode = s.data.mode,
    row = s.data.rows[seq]
  const keys = ['scene.depth', 'scene.color', 'scene.resolved', 'display.color']
  const temporal = mode === 'reprojected'
  if (temporal) keys.push('temporal.color', 'temporal.surface', 'temporal.marks', 'temporal.moving')
  const raw = unpack(row.captures)
  assert.deepEqual(Object.keys(raw).sort(), keys.sort())
  const data = {}
  for (const key of keys) {
    const inner =
      mode !== 'full' &&
      ['scene.depth', 'scene.color', 'temporal.marks', 'temporal.moving'].includes(key)
    data[key] = split(key, raw[key], inner)
  }
  const ground = geometry(data['scene.depth'], ...row.inner, seq, temporal)
  for (const v of data['display.color'])
    assert(v >= 0 && v <= 1 && Math.abs(v * 255 - Math.round(v * 255)) < 1e-4)
  return { data, ground }
}
const signature = ({ seq, z, center, revision, cycles, reads }) => [
  seq,
  z,
  center,
  revision,
  cycles,
  reads,
]
export function inspectFloor(api, records, version = 'approach', candidate = null) {
  verify(api, 'approach', records)
  assert.equal(!!candidate, version !== 'approach')
  if (candidate) {
    verify(api, version, candidate)
    for (const s of Object.values(records)) {
      assert.notEqual(s.id, candidate.reprojected.id)
      assert.notEqual(s.build.script, candidate.reprojected.build.script)
      assert(Date.parse(candidate.reprojected.started) > Date.parse(s.started))
    }
  }
  const all = { ...records, ...(candidate && { treatment: candidate.reprojected }) }
  const sources = Object.keys(all)
  for (const v of Object.values(all)) {
    if (v !== records.full) assert.notEqual(v.id, records.full.id)
    assert.deepEqual(v.data.rows.map(signature), records.full.data.rows.map(signature))
  }
  const metrics = Object.fromEntries([...phases, 'moving'].map((n) => [n, {}]))
  function point(name, k, v) {
    assert(Number.isFinite(v))
    const t = metrics[name]
    ;(t[k] ??= []).push(v)
  }
  const highlights = Object.fromEntries(phases.map((n) => [n, { count: 0, worst: null }]))
  let depthError = 0
  for (let seq = 48; seq < 168; seq++) {
    const p = {}
    for (const key of sources) {
      const { data, ground } = patches(all[key], seq)
      p[key] = data
      depthError = Math.max(depthError, ground)
    }
    if (candidate) {
      for (const key of [
        'scene.depth',
        'scene.color',
        'temporal.marks',
        'temporal.moving',
        'temporal.color',
        'temporal.surface',
      ])
        assert.deepEqual(p.reprojected[key], p.treatment[key], key)
      if (seq < 72) {
        assert.equal(
          records.reprojected.data.rows[seq].digest,
          candidate.reprojected.data.rows[seq].digest,
        )
        assert.deepEqual(p.reprojected, p.treatment)
      }
    }
    for (let k = 0; k < 960; k++) {
      const x = k % 48,
        y = Math.floor(k / 48)
      const i = sampleAt(x, y, seq, true)
      const target = luma(p.full['scene.resolved'], k)
      assert.equal(target, luma(p.full['scene.color'], k))
      const values = {
        coarse: luma(p.coarse['scene.resolved'], k),
        current: current(p.reprojected['scene.color'], i),
        accumulated: luma(p.reprojected['temporal.color'], k),
        resolved: luma(p.reprojected['scene.resolved'], k),
        ...(candidate && { treatment: luma(p.treatment['scene.resolved'], k) }),
      }
      const light = highlights[phase(seq)]
      const high = Math.max(
        ...[-39, -38, -37, -1, 0, 1, 37, 38, 39].map((offset) =>
          luma(p.reprojected['scene.color'], i.nearest + offset),
        ),
      )
      assert(Number.isFinite(high))
      if (values.accumulated > 2 * high) {
        light.count++
        const excess = values.accumulated - high
        if (!light.worst || excess > light.worst.excess)
          light.worst = { seq, x: 136 + x, y: 130 + y, target, high, excess, ...values }
      }
      for (const [name, value] of Object.entries(values)) {
        const e = Math.abs(value - target)
        point(phase(seq), name, e)
        if (moving(seq)) point('moving', name, e)
      }
    }
  }
  const result = {}
  for (const [k, columns] of Object.entries(metrics))
    result[k] = Object.fromEntries(Object.entries(columns).map(([k, a]) => [k, measure(a)]))
  return { depthError, highlights, phases: result }
}

function buckets() {
  const bins = new Uint32Array(511)
  let n = 0,
    sum = 0,
    max = 0
  return {
    add(v) {
      bins[v]++
      n++
      sum += v
      max = Math.max(max, v)
    },
    stats() {
      let tail = n,
        p99 = 0
      while ((tail -= bins[p99]) * 100 > n) p99++
      return { n, mean: sum / n, max, p99 }
    },
  }
}
async function screen(api, version, s, seq) {
  const path = directory(version, api) + s.data.mode + '.json.frames/' + seq + '.gz'
  const row = s.data.rows[seq]
  const rgb = await readFrame(path, 320 * 180 * 3, row.digest)
  const patch = split('display.color', unpack(row.captures)['display.color'], false)
  for (let k = 0; k < 960; k++) {
    const i = (130 + Math.floor(k / 48)) * 320 + 136 + (k % 48)
    for (let c = 0; c < 3; c++) assert.equal(rgb[3 * i + c], Math.round(patch[4 * k + c] * 255))
  }
  return rgb
}
async function whole(api, version, base, candidate) {
  const absolute = buckets(),
    travel = buckets(),
    still = buckets()
  const prior = new Int16Array(320 * 180 * 3)
  let same = 0
  const changes = []
  for (let seq = 48; seq < 168; seq++) {
    const a = await screen(api, 'approach', base.reprojected, seq)
    if (!candidate) {
      for (const s of [base.full, base.coarse]) await screen(api, 'approach', s, seq)
      continue
    }
    const b = await screen(api, version, candidate.reprojected, seq)
    const ref = await screen(api, 'approach', base.full, seq)
    const changed = []
    changes.push(changed)
    if (a.equals(b)) same++
    const move = moving(seq)
    for (let i = 0; i < a.length; i++) {
      const delta = b[i] - a[i]
      if (delta) changed.push(i, ref[i], a[i], b[i])
      absolute.add(Math.abs(delta))
      if (move) travel.add(Math.abs(delta - prior[i]))
      else still.add(Math.abs(delta))
      prior[i] = delta
    }
  }
  return candidate
    ? {
        changes,
        rgb: { same, absolute: absolute.stats(), travel: travel.stats(), still: still.stats() },
      }
    : { rgb: null }
}

// Keep every changed RGB channel, its reference and its position. Rebuild
// changes of the signed error even when an offset returns to zero. For an
// unchanged channel only its zero delta is known outside the measured patch.
export function replayFloorChanges(base, candidate, changes, rgb) {
  assert.equal(changes.length, 120)
  const n = 320 * 180 * 3
  let previous = new Int16Array(n)
  const absolute = buckets(),
    travel = buckets(),
    still = buckets()
  const deltaStats = { closer: 0, worse: 0, equal: 0, before: 0, after: 0, best: null, worst: null }
  let same = 0
  for (const [frame, entries] of changes.entries()) {
    const seq = frame + 48
    assert.equal(entries.length % 4, 0)
    const equal = base.reprojected.data.rows[seq].digest === candidate.reprojected.data.rows[seq].digest
    assert.equal(!entries.length, equal)
    if (equal) same++
    const now = new Int16Array(n)
    let previousIndex = -1
    for (let j = 0; j < entries.length; j += 4) {
      const [i, ref, a, b] = entries.slice(j, j + 4)
      assert(Number.isInteger(i) && previousIndex < i && i < n)
      previousIndex = i
      assert([ref, a, b].every((v) => Number.isInteger(v) && v >= 0 && v <= 255))
      assert.notEqual(a, b)
      now[i] = b - a
      const gain = Math.abs(ref - a) - Math.abs(ref - b)
      deltaStats[gain > 0 ? 'closer' : gain < 0 ? 'worse' : 'equal']++
      deltaStats.before += Math.abs(ref - a)
      deltaStats.after += Math.abs(ref - b)
      const site = {
        seq,
        x: Math.floor(i / 3) % 320,
        y: Math.floor(i / 960),
        channel: i % 3,
        ref,
        a,
        b,
        gain,
      }
      if (gain > (deltaStats.best?.gain ?? 0)) deltaStats.best = site
      if (gain < (deltaStats.worst?.gain ?? 0)) deltaStats.worst = site
    }
    const show = (v) => split('display.color', unpack(v.data.rows[seq].captures)['display.color'], false)
    const a = show(base.reprojected),
      b = show(candidate.reprojected)
    for (let k = 0; k < 960; k++) {
      const pixel = (130 + Math.floor(k / 48)) * 320 + 136 + (k % 48)
      for (let c = 0; c < 3; c++)
        assert.equal(now[3 * pixel + c], Math.round((b[4 * k + c] - a[4 * k + c]) * 255))
    }
    const move = moving(seq)
    for (let i = 0; i < n; i++) {
      absolute.add(Math.abs(now[i]))
      if (move) travel.add(Math.abs(now[i] - previous[i]))
      else still.add(Math.abs(now[i]))
    }
    previous = now
  }
  assert.deepEqual(rgb, {
    same,
    absolute: absolute.stats(),
    travel: travel.stats(),
    still: still.stats(),
  })
  return deltaStats
}

export function acceptFloor(result, rgb) {
  const { phases: p } = result
  const image = ['advance', 'reverse'].every((name) => {
    const { resolved, treatment } = p[name]
    return treatment.p95 <= resolved.p95 && treatment.mean <= resolved.mean
  })
  const reduction = 1 - p.moving.treatment.p95 / p.moving.resolved.p95
  const screen =
    rgb.still.mean <= 0.25 &&
    rgb.travel.mean <= 0.25 &&
    Math.max(rgb.still.p99, rgb.travel.p99, rgb.absolute.p99) <= 1
  return {
    image,
    reduction,
    screen,
    pass: image && screen && p.moving.treatment.p95 <= 0.9 * p.moving.resolved.p95,
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = process.argv.includes('--archive'),
    local = archive || process.argv.includes('--local')
  const args = process.argv.slice(2)
  for (const arg of args)
    assert(
      ['--archive', '--local'].includes(arg) ||
        Object.hasOwn(versions, arg) ||
        Object.hasOwn(drivers, arg),
      'unknown floor argument ' + arg,
    )
  const choices = args.filter((v) => Object.hasOwn(versions, v))
  assert(choices.length <= 1)
  const which = choices[0] ?? 'approach'
  const out = {}
  for (const api of Object.keys(drivers)) {
    if (process.argv.some((v) => Object.hasOwn(drivers, v)) && !process.argv.includes(api)) continue
    const modes = which === 'approach' ? names : ['reprojected']
    const get = (version, mode) => JSON.parse(readFileSync(directory(version, api) + mode + '.json'))
    const records = local
      ? Object.fromEntries(modes.map((m) => [m, get(which, m)]))
      : open(which, api).records
    const base = which === 'approach' ? records : open('approach', api).records
    const candidate = which === 'approach' ? null : records
    const summary = inspectFloor(api, base, which, candidate)
    const data = local ? { records, ...(await whole(api, which, base, candidate)) } : open(which, api)
    const { rgb } = data
    const reference = candidate ? replayFloorChanges(base, candidate, data.changes, rgb) : null
    if (archive)
      writeFileSync(
        root + which + '-' + api + '.json.gz',
        gzipSync(JSON.stringify(data), { level: 9 }),
        { flag: 'wx' },
      )
    if (local) assert.deepEqual(data, open(which, api))
    const decision = candidate ? acceptFloor(summary, rgb) : null
    out[api] = { ...summary, rgb, decision, reference }
    if (decision && !decision.pass) process.exitCode = 1
  }
  console.log(JSON.stringify(out, null, 2))
}
