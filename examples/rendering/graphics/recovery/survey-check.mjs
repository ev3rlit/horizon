import assert from 'node:assert/strict'
import { quantiles } from '../verify/clock.mjs'
import { unpack, plane, within } from './pixels.mjs'

const width = 320,
  height = 180,
  n = width * height
const focal = 90 / 0.28
const positions = [
  [0, 0, 0],
  [2800, 2800, 0],
  [2800, 2799.9, -0.3],
  [2800, 2800, 0],
  [0, 0, 0],
]
const writers = ['geometry.draw', 'survey.hit', 'terrain.draw']
const planes = [
  'scene.depth',
  'gbuffer.normal',
  'gbuffer.material',
  'gbuffer.albedo',
  'gbuffer.motion',
  'scene.color',
  'display.color',
]
function buffers(row, mode) {
  const captures = unpack(row.captures)
  assert.deepEqual(Object.keys(captures).sort(), [...planes].sort())
  const names =
    mode === 'reverse'
      ? [...writers].reverse()
      : ['plain', 'stones'].includes(mode)
        ? [writers[0], writers[2]]
        : writers
  assert.deepEqual(row.writers, names)
  assert(row.seen > 0 && row.bytes > 0 && row.bytes < 4 * 1024 * 1024)
  const p = planes.map((k, i) => plane(captures[k], width, height, i === 0 ? 1 : 4))
  const [depth, normal, material, albedo, motion, color, display] = p
  assert(depth.every((d) => d > 0 && d <= 1))
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 2; c++) within(motion[4 * i + c], 0, 0.00001, 'still velocity')
  return { depth, normal, material, albedo, motion, color, display, p }
}
function same(a, b, k, all = true) {
  for (const i of all ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4]) {
    const x = a.p[i],
      y = b.p[i],
      first = x.findIndex((v, j) => v !== y[j])
    assert.equal(
      first,
      -1,
      k + ' ' + planes[i] + ' differed at ' + first + ' ' + x[first] + ' ' + y[first],
    )
  }
}

// A sum of two sampled curves is affine on each fine cell, regardless of the diagonal.
function line(f, x) {
  const lo = Math.floor(10 * x),
    r = 10 * x - lo
  return (1 - r) * f(lo / 10) + r * f((lo + 1) / 10)
}
function earth(x, z) {
  return (
    line((t) => 0.78 * t + 0.18 * (1 - Math.cos(t * 1.6)) + 0.028 * Math.cos(6 * t), x) +
    line((t) => 0.07 * t + 0.1 * Math.sin(1.8 * t) + 0.012 * Math.sin(5 * t), z)
  )
}
function pixel(i) {
  return [((i % width) + 0.5 - 160) / focal, (Math.floor(i / width) + 0.5 - 90) / focal]
}
const drift = (values) => ({ max: Math.max(...values), p99: quantiles(values).p99 })
function ground(data, local) {
  const errors = [],
    steep = [],
    wet = [],
    rough = [],
    color = [],
    gloss = []
  for (let i = 0; i < n; i++) {
    const depth = 0.04 / data.depth[i]
    const [u, v] = pixel(i),
      x = u * depth,
      z = v * depth
    if (Math.hypot(x, z) > 2.2) continue
    const error = Math.abs(3.2 - depth - earth(x, z))
    errors.push(error)
    within(error, 0, 0.001, 'slope at ' + x + ',' + z)
    const dx = (earth(x + 1e-6, z) - earth(x - 1e-6, z)) * 5e5
    const dz = (earth(x, z + 1e-6) - earth(x, z - 1e-6)) * 5e5
    if (Math.hypot(dx, dz) > 1) steep.push(error)
    const at = 4 * i
    wet.push(data.material[at + 2])
    rough.push(data.normal[at + 2])
    if (local) {
      color.push(Math.max(...[0, 1, 2].map((c) => Math.abs(data.albedo[at + c] - local.albedo[at + c]))))
      gloss.push(Math.abs(data.normal[at + 2] - local.normal[at + 2]))
    }
  }
  assert(errors.length > n * 0.8 && steep.length > 1000)
  assert(Math.max(...rough) - Math.min(...rough) > 0.05)
  assert(Math.max(...wet) - Math.min(...wet) > 0.02)
  return {
    points: errors.length,
    steep: steep.length,
    height: drift(errors),
    steepHeight: drift(steep),
    wet: quantiles(wet),
    rough: quantiles(rough),
    ...(local && { albedoChange: drift(color), roughnessChange: drift(gloss) }),
  }
}

function sampleAt(surface, x, z, d) {
  const sx = 159.5 + (x * focal) / d,
    sy = 89.5 + (z * focal) / d
  const col = Math.floor(sx),
    row = Math.floor(sy)
  assert(col >= 0 && row >= 0 && col + 1 < width && row + 1 < height)
  const dx = sx - col,
    dy = sy - row,
    i = col + width * row
  // Reverse depth is affine across a projected triangle.
  const mix = (k) => surface[k] * (1 - dx) + surface[k + 1] * dx
  return 0.04 / (mix(i) * (1 - dy) + mix(i + width) * dy)
}
function anchors(row, bare, placed) {
  const contacts = [],
    tops = [],
    curves = []
  const ids = new Set()
  for (const stone of row.gravel) {
    assert(!ids.has(stone.id))
    ids.add(stone.id)
    const [wx, cy, z] = stone.position,
      x = wx - row.origin
    const anchor = cy - 0.06
    assert(Math.hypot(x, z) >= 0.65 && Math.hypot(x, z) < 2.15)
    assert.deepEqual(stone.scale, [0.064, 0.12, 0.064])
    const y = earth(x, z)
    within(anchor, y, 1e-6, 'scatter anchor')
    curves.push(Math.abs(anchor - y))
    const expected = 3.2 - anchor
    const actual = sampleAt(bare.depth, x, z, expected)
    contacts.push(Math.abs(actual - expected))
    within(actual, expected, 0.001, 'projected contact ' + stone.id)
    // Read the top over this anchor in the pass with instances. A nearest
    // pixel lands well inside a 64 mm top at this range and focal length.
    const front = expected - 0.12
    const i = Math.floor(160 + (x * focal) / front) + width * Math.floor(90 + (z * focal) / front)
    within(placed.normal[i * 4 + 3], 0.25, 1e-5, 'mesh coverage ' + stone.id)
    const measured = 0.04 / placed.depth[i]
    tops.push(Math.abs(measured - front))
    within(measured, front, 0.001, 'mesh top ' + stone.id)
  }
  assert(contacts.length > 50)
  return { n: contacts.length, contact: drift(contacts), mesh: drift(tops), anchors: drift(curves) }
}

export function crossing(u, v, [x, y, z], radius) {
  const a = u * u + v * v + 1,
    b = x * u - y + z * v
  const disc = b * b - a * (x * x + y * y + z * z - radius * radius)
  if (disc < 0) return null
  const first = (b - Math.sqrt(disc)) / a,
    last = (b + Math.sqrt(disc)) / a
  if (first >= 0.04) return { d: first, exit: false }
  return last >= 0.04 ? { d: last, exit: true } : null
}
function slab(u, v) {
  let lo = 0.04,
    hi = Infinity
  for (const [direction, a, b] of [
    [u, 0.13, 0.83],
    [1, 2.395, 2.765],
    [v, -0.15, 0.45],
  ]) {
    lo = Math.max(lo, Math.min(a / direction, b / direction))
    hi = Math.min(hi, Math.max(a / direction, b / direction))
  }
  return lo <= hi ? lo : Infinity
}
// Keep the strict zero-difference verdict, but finish the independent ray
// and sunlight tests even when an intermediate channel differs.
export function orderComparison(a, b) {
  const differences = {}
  for (const [i, name] of planes.entries()) {
    const x = a.p[i],
      y = b.p[i]
    assert.equal(x.length, y.length)
    const channels = i === 0 ? 1 : 4
    for (let j = 0; j < x.length; j++) {
      if (x[j] === y[j]) continue
      const v = (differences[name] ??= {
        count: 0,
        channels: Array(channels).fill(0),
        max: 0,
        worst: null,
      })
      v.count++
      v.channels[j % channels]++
      if (Math.abs(x[j] - y[j]) > v.max) {
        const pixel = Math.floor(j / channels)
        v.max = Math.abs(x[j] - y[j])
        v.worst = {
          x: pixel % width,
          y: Math.floor(pixel / width),
          channel: j % channels,
          before: x[j],
          after: y[j],
        }
      }
    }
  }
  return { exact: Object.keys(differences).length === 0, differences }
}
function mix(ground, scene, dim) {
  same(scene, dim, 'illuminance', false)
  const groups = Object.fromEntries(
    ['ground', 'mesh', 'entry', 'exit', 'sphere'].map((k) => [
      k,
      { n: 0, max: 0, lit: 0, maxRatioError: 0 },
    ]),
  )
  for (let i = 0; i < n; i++) {
    const [u, v] = pixel(i)
    const hit = crossing(u, v, [-0.014, -0.052, -0.005], 0.0145)
    const sphere = crossing(u, v, [0.18, -2.95, 0.21], 0.33)
    const options = [
      ['ground', 0.04 / ground.depth[i], 0],
      ['mesh', slab(u, v), 0.25],
      [hit?.exit ? 'exit' : 'entry', hit?.d ?? Infinity, 0.625],
      ['sphere', sphere?.d ?? Infinity, 0.625],
    ]
    options.sort((a, b) => a[1] - b[1])
    const [key, d, metal] = options[0]
    const actual = 0.04 / scene.depth[i],
      err = Math.abs(actual - d)
    within(actual, d, 0.001, 'hybrid depth ' + key + ' index ' + i)
    within(scene.normal[4 * i + 3], metal, 1e-4, 'hybrid surface ' + key)
    const g = groups[key]
    g.n++
    g.max = Math.max(g.max, err)
    const a = scene.color[i * 4],
      b = dim.color[i * 4]
    if (a > 0.01) {
      g.lit++
      g.maxRatioError = Math.max(g.maxRatioError, Math.abs(b / a - 0.25))
      within(b / a, 0.25, 0.001, 'sun response ' + key)
    }
  }
  for (const [k, g] of Object.entries(groups)) assert(g.lit > 0 && g.n > 0, k + ' not visible or lit')
  return groups
}

export function inspectSurvey(records) {
  const sequence = (mode) =>
    records[mode].data.rows.map((r, i) => {
      assert.equal(r.seq, i)
      const [origin, x, z] = positions[i]
      assert.equal(r.origin, origin)
      assert.equal(r.window.revision, i + 1)
      within(r.window.centerXZ[0], x, 1e-9, 'focus X')
      within(r.window.centerXZ[1], z, 1e-9, 'focus Z')
      return buffers(r, mode)
    })
  const plain = sequence('plain'),
    stones = sequence('stones')
  assert.equal(plain.length, 5)
  assert.equal(stones.length, 5)
  const metrics = plain.map((p, i) => {
    const r = records.stones.data.rows[i]
    assert.deepEqual(records.plain.data.rows[i].gravel, r.gravel)
    return { index: i, ...ground(p, i ? plain[0] : null), gravel: anchors(r, p, stones[i]) }
  })
  for (const [a, b] of [
    [0, 4],
    [1, 3],
    [1, 2],
  ]) {
    const [left, right] = [a, b].map((i) => records.stones.data.rows[i].gravel)
    assert.deepEqual(
      left.map((v) => v.id),
      right.map((v) => v.id),
    )
    for (const [j, s] of left.entries())
      for (let k = 0; k < 3; k++)
        within(s.position[k], right[j].position[k], 1e-6, 'anchor after handoff')
    if (b !== 2) for (const passes of [plain, stones]) same(passes[a], passes[b], 'on return')
  }
  const [mixed, reverse, dim] = ['mixed', 'reverse', 'dim'].map((m) => {
    const s = sequence(m)
    assert.equal(s.length, 1)
    return s[0]
  })
  const order = orderComparison(mixed, reverse)
  const hybrid = mix(plain[0], mixed, dim)
  // Even a one-code change must not conceal a different winning surface.
  assert(!order.differences['scene.depth'])
  assert(!order.differences['gbuffer.normal']?.channels[3])
  return { metrics, hybrid, order }
}

// Compare each new screen with the corresponding old screen. Deliberately
// changing roughness must not change a surface winner, motion, mask, or colour
// input. Judge the resulting displayed RGB separately from exact order invariance.
export function checkFilter(previous, next) {
  const rows = []
  for (const mode of ['plain', 'stones', 'mixed', 'reverse', 'dim']) {
    const data = previous[mode].data.rows,
      fresh = next[mode].data.rows
    assert.equal(data.length, fresh.length)
    for (const [i, r] of data.entries()) {
      const s = fresh[i]
      assert.deepEqual([s.gravel, s.window, s.origin], [r.gravel, r.window, r.origin])
      const a = buffers(r, mode),
        b = buffers(s, mode)
      const compare = orderComparison(a, b)
      for (const field of Object.keys(compare.differences))
        assert(['gbuffer.normal', 'scene.color', 'display.color'].includes(field))
      const changed = compare.differences['gbuffer.normal']
      if (changed) assert.equal(changed.count, changed.channels[2])
      const counts = new Uint32Array(256)
      let sum = 0,
        peak = 0
      for (let k = 0; k < a.display.length; k++) {
        if (k % 4 === 3) {
          assert.equal(a.display[k], b.display[k])
          continue
        }
        const gap = Math.abs(Math.round(a.display[k] * 255) - Math.round(b.display[k] * 255))
        assert(gap <= 255)
        sum += gap
        peak = Math.max(peak, gap)
        counts[gap]++
      }
      let p99 = 0,
        total = counts[0]
      while (total * 100 < 99 * n * 3) total += counts[++p99]
      const mean = sum / (n * 3)
      rows.push({
        mode,
        seq: i,
        roughness: changed?.count ?? 0,
        mean,
        p99,
        peak,
        pass: mean <= 0.25 && p99 <= 1,
      })
    }
  }
  return { pass: rows.every((r) => r.pass), rows }
}
