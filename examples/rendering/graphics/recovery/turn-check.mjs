import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { quantiles } from '../verify/clock.mjs'
import { sha } from '../verify/records.mjs'
import { plane, unpack } from './pixels.mjs'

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
  const red = new Float32Array(count),
    screen = new Uint8Array(count)
  for (let k = 0; k < count; k++) {
    const j = 4 * k
    const c = (red[k] = linear[j])
    const v = image[j]
    assert(c >= 0 && c === linear[j + 1] && c === linear[j + 2])
    assert(v >= 0 && v <= 1 && v === image[j + 1] && v === image[j + 2] && image[j + 3] === 1)
    screen[k] = Math.round(v * 255)
    if (mode === 'reference') {
      const inside = depth[k] > 0.0075
      assert(Math.abs(c - (inside ? 0.018 : 1)) < 0.0001)
      assert.equal(screen[k], inside ? 36 : 191)
    }
  }
  for (const v of depth) assert(Math.min(Math.abs(0.04 / v - 4), Math.abs(0.04 / v - 8)) < 1e-4)
  return { depth, red, screen }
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

// Use every display pixel. The three channels are checked for equality before
// reducing these neutral plates to one channel. Accumulate the two rests apart.
function scanner(up) {
  const still = tally(),
    motion = tally(),
    absolute = tally()
  const prior = new Int16Array(count)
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
        const delta = b.screen[i] - a.screen[i],
          magnitude = Math.abs(delta)
        absolute.add(magnitude)
        if (moving) motion.add(Math.abs(delta - prior[i]))
        else {
          still.add(magnitude)
          for (let side = 0; side < 2; side++) {
            const v = side ? b.red[i] : a.red[i]
            const diff = v - means[side][i]
            means[side][i] += diff / n
            squares[side][i] += diff * (v - means[side][i])
            if (n === 60) {
              rest[side] += Math.sqrt(squares[side][i] / 60) / (count * 2)
              means[side][i] = squares[side][i] = 0
            }
          }
        }
        prior[i] = delta
        if (!delta && b.red[i] === a.red[i]) continue
        changed++
        const x = i % width,
          y = Math.floor(i / width)
        perLane[half(x, y)].changed++
        if (!moving) atRest++
        if (ref.depth[i] > 0.0075) wrongSide++
        if (!footprint(b.depth, seq, x, y, up)) unsupported++
        const error = Math.abs(b.red[i] - ref.red[i]) - Math.abs(a.red[i] - ref.red[i])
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
            x = Math.abs(r.a.red[i] - r.ref.red[i]),
            y = Math.abs(r.b.red[i] - r.ref.red[i])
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
      const red = report(total)
      const rgb = { still: still.finish(), travel: motion.finish(), absolute: absolute.finish() }
      const pass =
        changed > 0 &&
        atRest === 0 &&
        wrongSide === 0 &&
        unsupported === 0 &&
        rest[1] <= rest[0] &&
        red.covered.pass &&
        red.exposed.pass &&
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
        ...red,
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
  const all = { taa: scanner(false), up: scanner(true) }
  for (let seq = 0; seq < 300; seq++) {
    const row = (id) => data[id].data.rows[seq]
    const ref = frame(row('reference'), seq, 'reference')
    for (const [mode, inspect] of Object.entries(all)) {
      const name = mode + 'Fresh'
      assert.deepEqual(row(mode).history, row(name).history)
      const a = frame(row(mode), seq, mode),
        b = frame(row(name), seq, name)
      if (ref) inspect.add(seq, ref, a, b)
    }
  }
  return { taa: all.taa.finish(), up: all.up.finish() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [api, driver] of Object.entries(drivers)) {
    if (process.argv.some((a) => Object.hasOwn(drivers, a)) && !process.argv.includes(api)) continue
    const archive = process.argv.includes('--archive'),
      local = process.argv.includes('--local')
    const file = root + 'turn-' + api + '.json.gz'
    const data =
      local || archive
        ? Object.fromEntries(
            modes.map((m) => [
              m,
              JSON.parse(
                readFileSync(
                  'artifacts/graphics-v1-04/' + driver + '/validation/' + api + '/turn/' + m + '.json',
                ),
              ),
            ]),
          )
        : read(file)
    const summary = inspectTurns(api, data)
    if (archive) writeFileSync(file, gzipSync(JSON.stringify(data), { level: 9 }), { flag: 'wx' })
    if (local) assert.deepEqual(data, read(file))
    console.log(JSON.stringify({ api, ...summary }, null, 2))
    if (!summary.taa.pass || !summary.up.pass) process.exitCode = 1
  }
}
