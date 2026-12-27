import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { quantiles } from '../verify/clock.mjs'
import { sha } from '../verify/records.mjs'
import { plane, unpack } from './pixels.mjs'
import { rays } from './turn-depth.mjs'

const root = 'docs/features/graphics/v1/measurements/recovery/'
const drivers = { webgpu: 'review', webgl2: 'staged' }
const modes = ['reference', 'taa', 'taaFresh', 'up', 'upFresh']
const revision = 'e7a6b228bb698568bbeb325928b8463dc6473cc7'
const width = 320,
  height = 180,
  count = width * height
const read = (path) => JSON.parse(gunzipSync(readFileSync(path)))
const lanes = ['horizontal', 'vertical', 'descending', 'ascending']
const half = (x, y) => Number(x >= 160) + 2 * Number(y >= 90)

function frame(r, seq, mode) {
  const up = mode.startsWith('up')
  assert.equal(r.seq, seq)
  assert.deepEqual(r.output, [width, height])
  assert.deepEqual(r.inner, up ? [214, 120] : [width, height])
  const raw = unpack(r.captures)
  if (seq < 60) {
    assert.deepEqual(raw, {})
    assert.equal(r.history, null)
    return
  }
  if (mode === 'reference') assert.equal(r.history, null)
  else {
    assert.equal(r.history.length, 2)
    for (const key of r.history) assert.equal(Buffer.from(key, 'base64').length, 32)
  }
  const depth = plane(raw['scene.depth'], ...r.inner, 1)
  const linear = plane(raw['scene.resolved'], width, height, 4)
  const image = plane(raw['display.color'], width, height, 4)
  const luma = new Float64Array(count),
    screen = new Uint8Array(3 * count)
  const geometry = { ...rays(depth, ...r.inner, seq, mode), linearSpread: 0, rgbSpread: 0 }
  for (let k = 0; k < count; k++) {
    const j = 4 * k
    luma[k] = 0.2126 * linear[j] + 0.7152 * linear[j + 1] + 0.0722 * linear[j + 2]
    assert.equal(image[j + 3], 1)
    for (let ch = 0; ch < 3; ch++) {
      const c = linear[j + ch],
        v = image[j + ch]
      const code = (screen[3 * k + ch] = Math.round(v * 255))
      assert(c >= 0 && v >= 0 && v <= 1 && Math.abs(v - code / 255) < 1e-6)
      if (mode === 'reference') {
        const inside = depth[k] > 0.0075
        assert(Math.abs(c - (inside ? 0.018 : 1)) < 0.0001)
        assert.equal(code, inside ? 36 : 191)
      }
    }
    if (linear[j] !== linear[j + 1] || linear[j] !== linear[j + 2]) geometry.linearSpread++
    if (image[j] !== image[j + 1] || image[j] !== image[j + 2]) geometry.rgbSpread++
  }
  return { depth, luma, screen, geometry, linear }
}

export function footprint(depth, seq, x, y, up) {
  const w = up ? 214 : width,
    h = up ? 120 : height
  const index = 1 + (seq % (up ? 18 : 8))
  const shift = (base) =>
    [...index.toString(base)].reverse().reduce((s, d, i) => s + Number(d) / base ** (i + 1), -0.5)
  const u = ((x + 0.5) * w) / width + shift(2) - 0.5,
    v = ((y + 0.5) * h) / height + shift(3) - 0.5
  for (const a of [Math.floor(u), Math.ceil(u)])
    for (const b of [Math.floor(v), Math.ceil(v)]) {
      if (Math.abs(u - a) > 1 - 1e-5 || Math.abs(v - b) > 1 - 1e-5) continue
      const k = Math.max(0, Math.min(a, w - 1)) + w * Math.max(0, Math.min(b, h - 1))
      if (depth[k] > 0.0075) return false
    }
  return true
}
function tally() {
  const bins = new Uint32Array(511)
  let n = 0,
    sum = 0,
    max = 0
  return {
    add(v) {
      bins[v]++
      n++
      sum += v
      max = Math.max(v, max)
    },
    finish() {
      let tail = n,
        i = 0
      while ((tail -= bins[i]) * 100 > n) i++
      return { n, mean: sum / n, max, p99: i }
    },
  }
}
function outcome() {
  const before = [],
    after = []
  return {
    add(a, b) {
      before.push(a)
      after.push(b)
    },
    finish() {
      const result = (v) => ({ ...quantiles(v), mean: v.reduce((s, x) => s + x, 0) / v.length })
      return { before: result(before), after: result(after) }
    },
  }
}
function check(before, after, kind) {
  return kind === 'covered'
    ? ['mean', 'p95', 'p99', 'max'].every((k) => after[k] <= before[k])
    : after.p95 <= before.p95 && after.mean <= before.mean
}

// All three RGB channels contribute independently. History filtering can split
// even neutral channels by one representable value. Keep the two stops apart.
function scanner(up) {
  const still = tally(),
    motion = tally(),
    absolute = tally()
  const prior = new Int16Array(3 * count)
  const recent = []
  const total = { covered: outcome(), exposed: outcome() }
  const perLane = lanes.map(() => ({ covered: outcome(), exposed: outcome(), changed: 0 }))
  let changed = 0,
    wrongSide = 0,
    reached = 0,
    unsupported = 0,
    atRest = 0,
    worst = null
  const rest = [0, 0]
  const means = [new Float64Array(count), new Float64Array(count)]
  const squares = [new Float64Array(count), new Float64Array(count)]
  return {
    add(seq, ref, a, b) {
      assert.deepEqual(a.depth, b.depth)
      const moving = seq >= 120 && seq < 240
      const n = seq < 120 ? seq - 59 : seq - 239
      for (let i = 0; i < count; i++) {
        let differs = false
        for (let ch = 0; ch < 3; ch++) {
          const k = 3 * i + ch
          const delta = b.screen[k] - a.screen[k],
            magnitude = Math.abs(delta)
          absolute.add(magnitude)
          if (moving) motion.add(Math.abs(delta - prior[k]))
          else still.add(magnitude)
          prior[k] = delta
          if (delta || b.linear[4 * i + ch] !== a.linear[4 * i + ch]) differs = true
        }
        if (!moving) {
          for (let side = 0; side < 2; side++) {
            const v = side ? b.luma[i] : a.luma[i]
            const diff = v - means[side][i]
            means[side][i] += diff / n
            squares[side][i] += diff * (v - means[side][i])
            if (n === 60) {
              rest[side] += Math.sqrt(squares[side][i] / 60) / (count * 2)
              means[side][i] = squares[side][i] = 0
            }
          }
        }
        if (!differs) continue
        changed++
        const x = i % width,
          y = Math.floor(i / width)
        perLane[half(x, y)].changed++
        if (!moving) atRest++
        if (ref.depth[i] > 0.0075) wrongSide++
        if (!footprint(b.depth, seq, x, y, up)) unsupported++
        const error = Math.abs(b.luma[i] - ref.luma[i]) - Math.abs(a.luma[i] - ref.luma[i])
        if (error > 0) reached++
        if (!worst || error > worst.error) worst = { seq, x, y, error }
      }
      recent.push({ ref, a, b })
      if (recent.length > 4) recent.shift()
      if (seq < 122 || seq > 241) return
      const [old, now, next, end] = recent
      for (let i = 0; i < count; i++) {
        const inside = now.ref.depth[i] > 0.0075
        if (
          inside === old.ref.depth[i] > 0.0075 ||
          inside !== next.ref.depth[i] > 0.0075 ||
          inside !== end.ref.depth[i] > 0.0075
        )
          continue
        const field = inside ? 'covered' : 'exposed'
        const lane = perLane[half(i % width, Math.floor(i / width))]
        for (let j = 1; j <= 3; j++) {
          const r = recent[j],
            x = Math.abs(r.a.luma[i] - r.ref.luma[i]),
            y = Math.abs(r.b.luma[i] - r.ref.luma[i])
          total[field].add(x, y)
          lane[field].add(x, y)
        }
      }
    },
    finish() {
      const report = (o) =>
        Object.fromEntries(
          ['covered', 'exposed'].map((k) => {
            const v = o[k].finish()
            return [k, { ...v, pass: check(v.before, v.after, k) }]
          }),
        )
      const rows = Object.fromEntries(
        perLane.map((r, i) => [lanes[i], { changed: r.changed, ...report(r) }]),
      )
      const errors = report(total)
      const rgb = { still: still.finish(), travel: motion.finish(), absolute: absolute.finish() }
      const pass =
        changed > 0 &&
        atRest === 0 &&
        wrongSide === 0 &&
        unsupported === 0 &&
        rest[1] <= rest[0] &&
        errors.covered.pass &&
        errors.exposed.pass &&
        Object.values(rows).every((r) => r.changed && r.covered.pass && r.exposed.pass) &&
        rgb.still.mean <= 0.25 &&
        rgb.travel.mean <= 0.25 &&
        Object.values(rgb).every((k) => k.p99 <= 1)
      return {
        pass,
        rest,
        changed,
        wrongSide,
        atRest,
        unsupported,
        worse: reached,
        worst,
        rgb,
        ...errors,
        lanes: rows,
      }
    },
  }
}
export function inspectTurns(api, data) {
  const device = read(root + 'qualification.json.gz')[api].field
  const id = sha(readFileSync('examples/rendering/graphics/recovery/turn.ts'))
  const seen = new Set()
  for (const name of modes) {
    const r = data[name]
    assert(r.id && !seen.has(r.id))
    seen.add(r.id)
    assert.deepEqual(
      [
        r.api,
        r.driver,
        r.input,
        r.data.mode,
        r.browser,
        r.width,
        r.height,
        r.build.revision,
        r.build.script,
      ],
      [
        api,
        drivers[api],
        id,
        name,
        device.browser,
        width,
        height,
        revision,
        data.reference.build.script,
      ],
    )
    assert.deepEqual(r.gpu.adapter, device.gpu.adapter)
    for (const s of [r.data.released, r.stats]) assert.equal(s.buffers + s.textures, 0)
    assert.equal(r.data.rows.length, 300)
  }
  const geometry = Object.fromEntries(
    modes.map((name) => [name, { sides: 0, edges: 0, n: 0, linearSpread: 0, rgbSpread: 0 }]),
  )
  function record(mode, row) {
    if (!row) return
    for (const key of Object.keys(geometry[mode])) geometry[mode][key] += row.geometry[key]
  }
  const all = { taa: scanner(false), up: scanner(true) }
  for (let seq = 0; seq < 300; seq++) {
    const row = (id) => data[id].data.rows[seq]
    const ref = frame(row('reference'), seq, 'reference')
    record('reference', ref)
    for (const [mode, inspect] of Object.entries(all)) {
      const name = mode + 'Fresh'
      assert.deepEqual(row(mode).history, row(name).history)
      const a = frame(row(mode), seq, mode),
        b = frame(row(name), seq, name)
      record(mode, a)
      record(name, b)
      if (ref) inspect.add(seq, ref, a, b)
    }
  }
  return { geometry, taa: all.taa.finish(), up: all.up.finish() }
}
// Keep sessions and history hashes independent. Only byte-identical captured
// payloads share a slot. Validate the reconstructed records before analysis.
const file = root + 'turn.json.gz'
function fromLocal() {
  const payloads = new Map()
  const records = []
  for (const [api, driver] of Object.entries(drivers)) {
    for (const mode of modes) {
      const record = JSON.parse(
        readFileSync(
          'artifacts/graphics-v1-04/' + driver + '/validation/' + api + '/turn/' + mode + '.json',
        ),
      )
      const digest = sha(JSON.stringify(record))
      for (const row of record.data.rows) {
        if (!payloads.has(row.captures)) payloads.set(row.captures, payloads.size)
        row.captures = payloads.get(row.captures)
      }
      records.push({ digest, record })
    }
  }
  return { payloads: [...payloads.keys()], records }
}
export function readTurns(packed = read(file)) {
  const { payloads, records } = packed
  assert.equal(new Set(payloads).size, payloads.length)
  const used = new Set()
  const out = { webgpu: {}, webgl2: {} }
  const ids = new Set()
  for (const { digest, record } of records) {
    const v = structuredClone(record)
    assert(!ids.has(v.id))
    ids.add(v.id)
    for (const row of v.data.rows) {
      const i = row.captures
      assert(Number.isInteger(i) && i >= 0 && i < payloads.length)
      used.add(i)
      row.captures = payloads[i]
    }
    assert.equal(sha(JSON.stringify(v)), digest)
    assert(modes.includes(v.data.mode) && !Object.hasOwn(out[v.api], v.data.mode))
    out[v.api][v.data.mode] = v
  }
  assert.equal(used.size, payloads.length)
  assert.equal(ids.size, modes.length * 2)
  return out
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = process.argv.includes('--archive')
  const local = archive || process.argv.includes('--local') ? fromLocal() : null
  if (archive) writeFileSync(file, gzipSync(JSON.stringify(local), { level: 9 }), { flag: 'wx' })
  const packed = read(file)
  if (local) assert.deepEqual(packed, local)
  const data = readTurns(packed)
  const result = {}
  for (const api of Object.keys(drivers)) {
    if (process.argv.some((a) => Object.hasOwn(drivers, a)) && !process.argv.includes(api)) continue
    const summary = (result[api] = inspectTurns(api, data[api]))
    if (!summary.taa.pass || !summary.up.pass) process.exitCode = 1
  }
  console.log(JSON.stringify(result, null, 2))
}
