// Standalone Float64 controls. No engine, reference renderer, GPU or saved product pixels.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const read = (path) => readFileSync(new URL(path, import.meta.url))
const json = (path) => JSON.parse(read(path))
const digest = (data) => createHash('sha256').update(data).digest('hex')
const base = '../../../../../../'
const s = json('shots.json'),
  d = json('d06.json'),
  rules = json('criteria.json')
const x = json('cases.json'),
  y = json('expected.json'),
  failures = json('failures.json')
const sources = json('sources.json')
function near(a, b, eps = 1e-12) {
  if (Array.isArray(b)) {
    assert.equal(a.length, b.length)
    b.forEach((target, i) => near(a[i], target, eps))
    return
  }
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= eps, String(a) + ' vs ' + String(b))
}
for (const data of [s, d, x, y]) assert.equal(data.version, 1)
assert.equal(rules.schema, 'offline.criteria.1')
assert.equal(new Set([...rules.seeds, ...rules.reference.seeds]).size, 10)
assert.equal(rules.seeds.length, 8)
assert.equal(rules.seeds[0], s.still.seed)
assert.deepEqual(rules.spp, [16, 64, 256])
assert.deepEqual([rules.budget.candidates, rules.budget.hours], [6, 8])
assert.equal(new Set(failures.map((f) => [f.phase, f.op, f.path].join('/'))).size, failures.length)
// These are abstract inputs to the later product tests. Only check that
// every mutation is addressable, independent and actually changes its input.
const control = json('control.json')
assert.equal(control.schema, 'offline.control.1')
assert.equal(failures.length, 23)
for (const f of failures) {
  assert.ok(/^P[0-4]$/.test(f.phase) && f.path.startsWith('/') && f.code && f.needs)
  const changed = structuredClone(control)
  const parts = f.path.slice(1).split('/')
  const key = parts.pop()
  const parent = parts.reduce((obj, k) => obj[k], changed)
  assert.ok(Object.hasOwn(parent, key), f.path)
  if (f.op === 'set') parent[key] = f.value
  else if (f.op === 'remove') {
    if (Array.isArray(parent)) parent.splice(Number(key), 1)
    else delete parent[key]
  } else if (f.op === 'duplicate') parent.push(structuredClone(parent[key]))
  else if (f.op === 'truncate') parent[key].bytes.splice(-f.value)
  else if (f.op === 'cancel') parent[key].status = 'cancelled'
  else assert.fail(f.op)
  assert.notDeepEqual(changed, control, f.path)
  assert.deepEqual(changed.views.right, control.views.right)
  assert.equal(changed.published, control.published)
}
assert.deepEqual(control, json('control.json'))
assert.deepEqual(
  s.views.map((v) => v.size),
  [
    [1024, 1536],
    [1939, 811],
    [950, 1330],
  ],
)
for (const {
  size: [w, h],
  camera,
  roi,
} of s.views) {
  assert.equal(Object.keys(roi).length, 3)
  for (const [a, b, p, q] of Object.values(roi))
    assert.ok(a >= 0 && b >= 0 && p > 0 && q > 0 && a + p <= w && b + q <= h)
  near(Math.hypot(...camera.rotation), 1)
  near((camera.iso * camera.shutter) / (120 * camera.aperture ** 2), 1 / 128)
}
const { periodSeconds: T, count, fps } = s.clip
assert.equal(count, 288)
assert.equal(count, T * fps)
const phase = s.still.seconds / T
near(phase, y.phase)
near(
  s.desert.radiiM.map((r) => r * phase),
  y.frontM,
)
near(
  s.structure.verticalWeights.map((w) => (s.structure.reachM * phase) / w),
  y.verticalM,
)
const arrivals = s.desert.marks.map(({ position: [a, , b] }) =>
  s.desert.radiiM.slice(0, 2).map((r) => (T * Math.hypot(a, b)) / r),
)
near(arrivals, y.arrivalS)
for (const n of Array.from({ length: count }, (_, i) => count - 1 - i)) near(n / fps / T, n / count)
near((x.frame.n / fps / T) * s.desert.radiiM[0], y.frame.frontM)
assert.notEqual(y.frame.frontM, y.frontM[0])

assert.equal(d.mask.length, 78)
assert.ok(
  d.mask.every(
    (v, i) => v >= 0 && v < d.options.width * d.options.height && (i === 0 || v > d.mask[i - 1]),
  ),
)
assert.equal(digest(JSON.stringify(d.mask)), d.maskDigest)
const [red, white, closed] = d.variants
assert.deepEqual(red.meanDirect, white.meanDirect)
const ratio = (v) => v.meanIndirect[0] / v.meanIndirect[1]
assert.ok(ratio(red) > ratio(white))
near([...closed.meanDirect, ...closed.meanIndirect], Array(6).fill(0))
if (process.argv.includes('--baseline')) {
  for (const [name, hash] of Object.entries(sources)) assert.equal(digest(read(base + name)), hash, name)
  const report = json(base + 'examples/rendering/demos/reference/reference.json')
  const probe = json('../../evidence/01/d06.json')
  const scene = json('../../evidence/01/scene.json')
  for (const [i, v] of d.variants.entries()) {
    const r = report.results[i]
    assert.deepEqual(
      [v.id, v.triangles, v.legacyScene, v.meanDirect, v.meanIndirect, d.maskDigest],
      [r.label, r.triangles, r.scene, r.direct, r.indirect, r.maskDigest],
    )
    assert.equal(v.input01, probe.runs[i].distances[0].scene)
    assert.notEqual(v.input01, v.legacyScene)
  }
  assert.deepEqual(report.light, d.light)
  assert.equal(report.spp, d.spp)
  for (const [key, value] of Object.entries(d.options)) assert.equal(report[key], value)
  for (const [i, v] of s.views.entries()) {
    const a = scene.captures[i]
    assert.deepEqual([v.scene, v.detail, v.size, v.camera], [a.scene, a.detail, a.size, a.film])
  }
  for (const [i, w] of s.worldBeforeMigration.entries())
    for (const k of Object.keys(w)) assert.deepEqual(w[k], scene.inventoryRows[i][1][k])
  assert.deepEqual(
    s.desert.marks,
    scene.inventoryRows[1][1].rulerInputs.map(({ id, surface, position }) => ({
      id,
      surface,
      position,
    })),
  )
  console.log(
    'baseline hashes:',
    Object.keys(sources).length,
    'legacy D06 scene IDs differing:',
    d.variants.length,
  )
}

// Composite Simpson on cos(theta). The stored targets use Gauss-Legendre nodes.
function nodes(n, lo, hi) {
  const step = (hi - lo) / n
  return Array.from({ length: n + 1 }, (_, i) => [
    lo + step * i,
    (step / 3) * (i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2),
  ])
}
const a = x.diffuse
near(a.rho * 0, y.diffuse.black)
near(a.rho * a.environment, y.diffuse.uniform)
near((a.rho * a.normalLux) / Math.PI, y.diffuse.direct)
near(a.cd / (a.rectM[0] * a.rectM[1]), y.diffuse.rect)
function metal(roughness, f0, n) {
  const a2 = roughness ** 4
  let total = 0
  for (const [mu, w] of nodes(n, 0, 1)) {
    const h2 = (1 + mu) / 2
    const D = a2 / (Math.PI * (1 + (a2 - 1) * h2) ** 2)
    const V = 0.5 / (mu + Math.sqrt(a2 + (1 - a2) * mu ** 2))
    const F = f0 + (1 - f0) * (1 - Math.sqrt(h2)) ** 5
    total += w * 2 * Math.PI * mu * D * V * F
  }
  return total * x.metal.environment
}
near(1 - Math.log(2), y.roughWhite)
for (const n of [8192, 16384]) {
  near(metal(1, 1, n), y.roughWhite)
  near(
    x.metal.f0.map((v) => metal(x.metal.roughness, v, n)),
    y.metal,
  )
}

// Rectangular light -> diffuse patch -> infinitesimal receiver.
// Test every extreme of the convex projected light/patch at the two screens.
const l = x.slit
const [rx, ry, rz] = l.receiver
assert.deepEqual(l.receiverNormal, [-1, 0, 0])
assert.equal(rz, 0)
for (const edge of [-l.halfExtent, l.halfExtent]) {
  const t = (rx - l.blockerX) / (rx - edge)
  assert.ok(t > 0 && t < 1 && l.halfExtent * t < l.halfZ)
  for (const [height, [low, high]] of [
    [l.lightY, l.upper],
    [l.floorY, l.lower],
  ]) {
    const yCross = ry + (height - ry) * t
    assert.ok(low < yCross && yCross < high)
  }
}
assert.ok(l.blockerX > l.halfExtent && l.lower[1] < ry && l.upper[0] > ry)
near([y.slit.direct, y.slit.closed], [0, 0])
function slit(n) {
  const points = nodes(n, -l.halfExtent, l.halfExtent)
  const dy = ry - l.floorY,
    h = l.lightY - l.floorY
  let total = 0
  for (const [u, wu] of points)
    for (const [v, wv] of points) {
      const toEye = (dy * (rx - u)) / ((rx - u) ** 2 + dy ** 2 + v ** 2) ** 2
      let irradiance = 0
      for (const [p, wp] of points)
        for (const [q, wq] of points)
          irradiance += (wp * wq * h * h) / (h * h + (p - u) ** 2 + (q - v) ** 2) ** 2
      total += wu * wv * toEye * irradiance
    }
  return l.lightRGB.map((c) => (c * total * l.floorRho * l.receiverRho) / Math.PI ** 2)
}
near(slit(40), y.slit.indirect, 3e-8)
const indirect = slit(80)
near(indirect, y.slit.indirect, 2e-9)

const p = x.panel
const heights = p.wear.map((v) => p.amplitudeM * (1 - 2 * v) + p.datumM)
near(heights, y.heightM)
const midpoint = ([i, j]) => p.baseM[i].map((a, k) => (a + p.baseM[j][k]) / 2)
near(midpoint(p.diagonal), p.centerM)
near(midpoint([...p.diagonal].reverse()), p.centerM)
const point = [p.centerM[0], p.centerM[1], p.centerM[2] + heights[2]]
near(point, y.centerM)
near(
  p.slantStartM.map((a, k) => a + y.slantT * p.slantDirection[k]),
  point,
)
near(-p.slantStartM[2] / p.slantDirection[2], y.unrefinedT)
assert.deepEqual(
  p.cutout.map((v) => v >= 0.5),
  y.coverage,
)
const m = x.mirror
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)
const normal = m.planeNormal.map((v) => v / Math.hypot(...m.planeNormal))
const first = (dot(m.planePoint, normal) - dot(m.eye, normal)) / dot(m.incoming, normal)
const reflected = m.incoming.map((v, i) => v - 2 * dot(normal, m.incoming) * normal[i])
near(reflected, [1, 0, 0])
near([first, (m.targetX - m.eye[0] - first * m.incoming[0]) / reflected[0]], y.hitM)

const f = x.frame
for (const [offsets, ticks, paths] of [
  [[-3, -1, 1, 3], y.frame.normalTicks384, y.frame.paths],
  [[1, 3], y.frame.cutTicks384, y.frame.cutPaths],
]) {
  assert.deepEqual(
    offsets.map((t) => (f.n * 384) / f.fps + t),
    ticks,
  )
  assert.equal(offsets.length * f.spp, paths)
}
assert.equal(f.spp - f.startSPP, y.frame.additionalPerTime)
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length
const pixel = [mean(f.r), f.g, 0]
near(pixel, y.frame.mean)
assert.deepEqual(
  pixel.map((v) =>
    Math.round(255 * (v < 0.0031308 ? 12.92 * v : 1.055 * Math.min(v, 1) ** (1 / 2.4) - 0.055)),
  ),
  y.frame.legacyRGB,
)
const q = mean(x.pairs)
const half =
  rules.statistics.t7 * Math.sqrt(mean(x.pairs.map((v) => (v - q) ** 2)) / (x.pairs.length - 1))
near(q, y.pairMean)
near([q - half, q + half], y.pairCI)
console.log(
  'PASS',
  JSON.stringify({
    shots: s.views.length,
    rois: s.views.reduce((n, v) => n + Object.keys(v.roi).length, 0),
    frames: count,
    d06Mask: d.mask.length,
    metal: y.metal,
    indirect,
    negativeVectors: failures.length,
  }),
)
