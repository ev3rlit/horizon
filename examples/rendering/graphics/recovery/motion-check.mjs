import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { quantiles } from '../verify/clock.mjs'
import { comparison } from '../verify/rgb.mjs'
import { sha } from '../verify/records.mjs'
import { inspectClock } from './qualification.mjs'
import { unpack, plane, rgb, srgb, within } from './pixels.mjs'

const w = 320,
  h = 180
const rows = [54, 63, 72, 81, 90, 99, 108, 117]
const energy = [0.18, 1, 4, 0.018]
const aperture = (n) => 40.2 + Math.min(Math.max(0, n - 119), 120) * 2.02
const pole = (n, x) => Math.abs(x + 0.5 - aperture(n)) < 11.8
const mean = (v) => v.reduce((sum, x) => sum + x, 0) / v.length

// Integrate against the new analytic input, without importing the authoring code.
export function maskAt(seq) {
  const still = [],
    edges = [],
    reveals = []
  const stable = seq < 120 || seq >= 240
  for (const [i, y] of rows.entries()) {
    for (let x = 0; x < w; x++) {
      const gap = Math.abs(x + 0.5 - aperture(seq)) - 11.8
      const dx = Math.min(Math.abs(x + 0.5 - w / 3), Math.abs(x + 0.5 - (2 * w) / 3))
      const k = y * w + x
      if (stable && gap >= 2 && dx >= 2) still.push(k)
      if (Math.abs(gap) < 2) edges.push([k])
      for (let age = 0; age < 3; age++) {
        const t = seq - age
        if (t >= 120 && t < 240 && pole(t - 1, x) && ![0, 1, 2].some((off) => pole(t + off, x)))
          reveals.push([k, i * w + x, age])
      }
    }
  }
  return { seq, still, edges, reveals }
}
const masks = Array.from({ length: 240 }, (_, i) => maskAt(i + 60))

export function checkPatches(patches, screen) {
  const p = (name, n = 4) => plane(patches[name], w, h, n)
  const depth = p('scene.depth', 1),
    normal = p('gbuffer.normal'),
    material = p('gbuffer.material'),
    albedo = p('gbuffer.albedo'),
    motion = p('gbuffer.motion'),
    before = p('scene.color'),
    after = p('scene.resolved'),
    display = p('display.color')
  const samples = [0, 0, 0, 0],
    codes = [0, 0, 0, 0],
    linear = [0, 0, 0, 0]
  let depthError = 0,
    linearError = 0,
    displayError = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = x + y * w
      const id = pole(60, x) && Math.abs(y + 0.5 - h / 2) < 42.3 ? 3 : Math.floor((3 * (x + 0.5)) / w)
      const d = 0.04 / depth[i]
      depthError = Math.max(depthError, Math.abs(d - (id === 3 ? 4 : 8)))
      // Negative z is represented by cell -1 and a positive f32 offset. Test
      // the stored transform independently, as well as the ideal metric plane.
      const centerZ = id === 3 ? -4.001 : -8.03125
      const encodedDepth = 1024 - Math.fround(1024 + centerZ) - (id === 3 ? 0.001 : 0.03125)
      within(d, encodedDepth, 1e-5, 'encoded view distance')
      within(d, id === 3 ? 4 : 8, 0.001, 'absolute view distance')
      for (let j = 0; j < 2; j++) within(motion[i * 4 + j], 0, 1e-5, 'static motion')
      const value = energy[id]
      const encoded = Math.round(255 * srgb((value * (1 + value / 25)) / (1 + value)))
      for (let j = 0; j < 4; j++) {
        const k = 4 * i + j
        within(
          normal[k],
          j === 2 ? [0.25, 0.5, 0.75, 0.125][id] : 0,
          0.0005,
          'oct normal / roughness / metal',
        )
        within(material[k], 0, 0.00001, 'standard material')
        within(albedo[k], j === 3 ? 1 : 0.18, 0.004, 'decoded albedo')
        if (j === 3) continue
        within(before[k], value, 0.001, 'HDR')
        within(after[k], value, 0.001, 'unscaled resolve')
        linearError = Math.max(linearError, Math.abs(before[k] - value), Math.abs(after[k] - value))
        const shown = Math.round(255 * display[k])
        assert.equal(screen[i * 3 + j], shown)
        within(shown, encoded, 1, 'Reinhard + sRGB')
        displayError = Math.max(displayError, Math.abs(shown - encoded))
      }
      codes[id] = screen[i * 3]
      linear[id] = before[4 * i]
      samples[id]++
    }
  assert(samples.every((v) => v > 0))
  assert(codes[0] < codes[1] && codes[1] < codes[2] && codes[2] < 255)
  return { samples, codes, linear, depthError, linearError, displayError }
}

export function quality(all, reference) {
  const ages = [[], [], []]
  const stops = [[], []]
  let worst
  for (const [i, m] of masks.entries()) {
    const at = all[i].linear,
      baseline = reference[i].linear
    for (const [k, index, age] of m.reveals) {
      const err = Math.abs(at[index] - baseline[index])
      if (!worst || err > worst.err) worst = { seq: m.seq, x: k % w, y: Math.floor(k / w), err, age }
      ages[age].push(err)
    }
    const stop = stops[m.seq < 120 ? 0 : 1]
    for (const [j, k] of m.still.entries()) {
      const index = rows.indexOf(Math.floor(k / w)) * w + (k % w)
      const s = (stop[j] ??= { index, values: [] })
      assert.equal(s.index, index)
      s.values.push(at[index])
    }
  }
  const sd = stops.map((stop) =>
    stop.map(({ values }) => {
      assert.equal(values.length, 60)
      const center = mean(values)
      return Math.sqrt(mean(values.map((v) => (v - center) ** 2)))
    }),
  )
  const errors = ages.flat()
  return {
    periods: sd.map(mean),
    deviation: mean(sd.flat()),
    byAge: ages.map(quantiles),
    reveal: quantiles(errors),
    mean: mean(errors),
    worst,
  }
}

// A 2 mm box also has side faces. Keep the registered front-face masks
// above, then inspect both leading and trailing edges independently against
// the unjittered 3D reference. Near a raster tie the reference decides.
export function boundary(reference) {
  const points = { uncovered: [], covered: [] }
  let ties = 0,
    side = 0
  const moving = reference.map(({ linear }, i) => {
    const cx = aperture(i + 60)
    const projected = (x) => 160 + ((x - 160) * 4) / 4.002
    const lo = Math.min(cx - 11.8, projected(cx - 11.8))
    const hi = Math.max(cx + 11.8, projected(cx + 11.8))
    return linear.map((value, k) => {
      const x = k % w
      const inside = value < 0.04
      within(
        value,
        inside ? energy[3] : energy[Math.floor(((x + 0.5) * 3) / w)],
        0.001,
        'reference plate',
      )
      const margin = Math.min(x + 0.5 - lo, hi - x - 0.5)
      if (margin > 0 !== inside) {
        assert(Math.abs(margin) <= 0.01, 'occluder silhouette')
        ties++
      }
      if (inside !== pole(i + 60, x)) side++
      return inside
    })
  })
  for (let t = 60; t < 180; t++)
    for (const [index, state] of moving[t].entries()) {
      if (
        moving[t - 1][index] === state ||
        moving[t + 1][index] !== state ||
        moving[t + 2][index] !== state
      )
        continue
      for (let age = 0; age < 3; age++)
        points[state ? 'covered' : 'uncovered'].push({ frame: t + age, index, age })
    }
  return { ties, side, points }
}

export function edges(frames, reference, masks) {
  return Object.fromEntries(
    Object.entries(masks.points).map(([name, list]) => {
      let worst
      const values = list.map(({ frame, index, age }) => {
        const error = Math.abs(frames[frame].linear[index] - reference[frame].linear[index])
        if (!worst || error > worst.error)
          worst = { seq: frame + 60, x: index % w, y: rows[Math.floor(index / w)], age, error }
        return error
      })
      return [name, { ...quantiles(values), mean: mean(values), worst }]
    }),
  )
}

export function compareScreens(before, after) {
  const diff = comparison(w, h)
  let moving = 0
  for (const [i, m] of masks.entries()) {
    const a = before[i],
      b = after[i]
    assert.deepEqual(a.history, b.history, 'changed stored image or surface at ' + m.seq)
    diff.sample(m, a.screen, b.screen)
    if (m.seq >= 120 && m.seq < 240 && !a.screen.equals(b.screen)) moving++
  }
  return { ...diff.finish(), moving }
}

export function fixed(data, mode) {
  assert.equal(data.rows.length, 300)
  const samples = []
  for (const [i, r] of data.rows.entries()) {
    assert.equal(r.seq, i)
    assert.deepEqual(r.output, [w, h])
    assert.deepEqual(r.inner, mode.startsWith('up') ? [214, 120] : [w, h])
    assert.equal(r.blur, mode === 'shutter')
    assert(r.bytes > 0 && r.bytes < 32 * 1024 * 1024)
    if (i < 60) {
      assert.equal(r.capture, null)
      continue
    }
    const { rgb: rgba, history, linear, patches } = unpack(r.capture)
    const screen = rgb(rgba, w, h)
    if (mode === 'reference') assert.equal(history, null)
    else {
      assert.equal(history.length, 2)
      for (const digest of history) assert.equal(Buffer.from(digest, 'base64').length, 32)
    }
    assert.equal(linear.length, rows.length * w)
    assert(linear.every((x) => Number.isFinite(x) && x >= 0))
    samples.push({ screen, history, linear, patches })
  }
  return samples
}

const levels = [
  [1, 1],
  [2, 3],
  [10, 17],
  [1, 2],
]
export function adaptive(s) {
  const { mode, rows } = s.data
  const pressure = mode === 'pressure'
  assert.equal(rows.length, pressure ? 52 : 110)
  const target = pressure ? 0.01 : 100
  let current = pressure ? 0 : 3
  let last,
    submission = 0,
    low = 0,
    high = 0,
    age = 0
  const moves = [],
    times = []
  const stale = (r, at, i) => {
    if (i === at) assert.deepEqual(r, { next: rows[i].decision.next, reason: 'stale' })
    else assert.equal(r, null)
  }
  for (const [i, r] of rows.entries()) {
    const { ticket: t, policy, points, timing, decision, reads } = r
    const cut = i === 0 || i === 18
    const storage = cut ? 'reset' : current === last ? 'keep' : 'revalidate'
    assert.deepEqual(policy, { targetMs: target, initial: pressure ? 0 : 3, deviceGeneration: 1 })
    assert.deepEqual(
      [r.seq, t.seq, t.level, t.cut, t.storage, t.deviceGeneration, r.blur],
      [i, i, current, cut, storage, 1, true],
    )
    assert.equal(t.time, i / 60)
    assert.equal(t.continuity, i === 18 ? 'cameraCut' : 'continuous')
    assert.deepEqual(t.scale, levels[current])
    assert.deepEqual(r.output, [319, 177])
    assert.deepEqual(
      r.inner,
      r.output.map((n) => Math.ceil((n * t.scale[0]) / t.scale[1])),
    )
    assert(t.submission > submission)
    submission = t.submission
    inspectClock(timing, r.idleMs, submission, s.api)
    const valid = Number(!cut)
    assert.deepEqual(reads.slice(0, 3), [valid, valid, valid])
    within(reads[3], cut ? 0 : 1 / 60, 1e-7, 'history delta')
    assert(Object.values(points).flat().every(Number.isFinite))
    if (cut) assert.equal(points.peak[0], 0)
    else if (i % 48) within(points['motionBlur.velocity'][0], 1.125, 0.01, 'half-open shutter velocity')
    if (storage === 'revalidate')
      moves.push({ seq: i, from: last, to: current, inner: r.inner, valid: reads.slice(0, 3) })
    last = current
    stale(r.delayed, 40, i)
    stale(r.duplicate, 8, i)
    const ms = timing.gpu
    if (ms !== null) times.push(ms)
    if (i === 5) {
      assert.equal(decision, null)
      continue
    }
    let reason = 'hold'
    if (ms === null) {
      low = high = 0
      reason = 'missing'
    } else {
      high = ms > 1.05 * target ? high + 1 : 0
      low = ms < 0.8 * target ? low + 1 : 0
      age++
      if (age >= 12 && ((high >= 3 && current < 3) || (low >= 30 && current > 0))) {
        reason = high >= 3 ? 'over' : 'spare'
        current += high >= 3 ? 1 : -1
        low = high = age = 0
      }
    }
    assert.deepEqual(decision, {
      reason,
      next: { level: current, lastSeq: i, high, low, sinceSwitch: age },
    })
  }
  assert.deepEqual(
    moves.map((m) => m.to),
    pressure ? [1, 2, 3] : [2, 1, 0],
  )
  return { moves, query: quantiles(times), missing: rows.length - times.length }
}

const fixedModes = ['reference', 'taa', 'taaFresh', 'up', 'upFresh', 'shutter']
const drivers = { webgpu: 'review', webgl2: 'staged' }
const docs = 'docs/features/graphics/v1/measurements/recovery/'
const modes = [...fixedModes, 'pressure', 'headroom']
const replaced = ['taaFresh', 'upFresh', 'shutter', 'pressure', 'headroom']
function collect(api, second) {
  return Object.fromEntries(
    (second ? replaced : modes).map((mode) => [
      mode,
      JSON.parse(
        readFileSync(
          'artifacts/graphics-v1-04/' +
            drivers[api] +
            '/validation/' +
            api +
            (second ? '/trailing/' : '/') +
            mode +
            '.json',
        ),
      ),
    ]),
  )
}
export function auditMotion(api, original, second) {
  if (second) assert.deepEqual(Object.keys(second).sort(), [...replaced].sort())
  const records = { ...original, ...second }
  const input = sha(readFileSync('examples/rendering/graphics/recovery/motion.ts'))
  const gate = JSON.parse(gunzipSync(readFileSync(docs + 'qualification.json.gz')))[api].field
  const sessions = new Set()
  for (const mode of modes) {
    const r = records[mode]
    assert(r.id && !sessions.has(r.id))
    sessions.add(r.id)
    assert.deepEqual(
      [r.api, r.driver, r.browser, r.input, r.data.mode],
      [api, drivers[api], gate.browser, input, mode],
    )
    assert.deepEqual(r.gpu.adapter, gate.gpu.adapter)
    assert.equal(r.stats.buffers + r.stats.textures, 0)
    assert.equal(r.data.released.buffers + r.data.released.textures, 0)
    if (second && replaced.includes(mode)) {
      assert.equal(r.build.revision, '3370da91c5f264058f582c027e9c80f3db8df56e')
      assert.equal(r.build.script, second.taaFresh.build.script)
      assert.notEqual(r.id, original[mode].id)
      assert.notEqual(r.build.script, original[mode].build.script)
    } else {
      assert.equal(r.build.revision, '68213f5148910a2688238c43b66fee4f23484d88')
      assert.equal(r.build.script, records.reference.build.script)
    }
  }
  const frames = Object.fromEntries(fixedModes.map((name) => [name, fixed(records[name].data, name)]))
  const patches = checkPatches(frames.reference[0].patches, frames.reference[0].screen)
  const metrics = Object.fromEntries(
    fixedModes.map((name) => [name, quality(frames[name], frames.reference)]),
  )
  const silhouette = boundary(frames.reference)
  const edgeMetrics = Object.fromEntries(
    fixedModes.map((name) => [name, edges(frames[name], frames.reference, silhouette)]),
  )
  const results = {}
  for (const name of ['taa', 'up']) {
    const before = metrics[name],
      after = metrics[name + 'Fresh']
    const rgb = compareScreens(frames[name], frames[name + 'Fresh'])
    const stable = after.deviation <= before.deviation,
      reveal = after.reveal.p95 <= before.reveal.p95
    const inherited = edgeMetrics[name],
      changed = edgeMetrics[name + 'Fresh']
    const front = ['mean', 'p95', 'p99', 'max'].every((k) => changed.covered[k] <= inherited.covered[k])
    const trailing = changed.uncovered.p95 <= inherited.uncovered.p95
    const registered = stable && reveal && rgb.result.pass
    results[name] = {
      rgb,
      stable,
      reveal,
      registered,
      front,
      trailing,
      pass: registered && front && trailing,
    }
  }
  const shutter = compareScreens(frames.taaFresh, frames.shutter)
  assert(shutter.moving > 0)
  return {
    patches,
    silhouette: { side: silhouette.side, ties: silhouette.ties },
    edgeMetrics,
    metrics,
    results,
    shutter,
    pressure: adaptive(records.pressure),
    headroom: adaptive(records.headroom),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.argv.includes('--local'),
    archive = process.argv.includes('--archive')
  for (const api of Object.keys(drivers)) {
    if (process.argv.some((v) => Object.hasOwn(drivers, v)) && !process.argv.includes(api)) continue
    const second = process.argv.includes('--trailing')
    const file = docs + (second ? 'trailing-' : 'motion-') + api + '.json.gz'
    const read = (f = file) => JSON.parse(gunzipSync(readFileSync(f)))
    const records = archive || local ? collect(api, second) : read()
    const summary = second
      ? auditMotion(api, read(docs + 'motion-' + api + '.json.gz'), records)
      : auditMotion(api, records)
    if (archive) writeFileSync(file, gzipSync(JSON.stringify(records), { level: 9 }), { flag: 'wx' })
    if (local) assert.deepEqual(records, read())
    console.log(JSON.stringify({ api, ...summary }, null, 2))
  }
}
