// Deterministic negative controls. No external texture files.
import assert from 'node:assert/strict'
import * as representation from '@everlight/rendering/representation'
import * as material from '@everlight/rendering/material'
import * as features from '@everlight/rendering/features'
import * as catalog from '../procedural-material/catalog/improvement/structure.mjs'

const grid = { columns: 64, rows: 64, spacing: 1 / 64, origin: [0, 0] }
const plane = (f) => Float32Array.from({ length: 4096 }, (_, i) => f(i % 64, i >> 6))
const total = (a) => a.reduce((x, y) => x + y, 0)
const raster = (a) => features.createRaster(grid, a)
const spatial = (values) =>
  representation.statistics.spatial([{ id: 'all', width: 64, height: 64, x: 0, y: 0, values }])
const compare = (a, b) => representation.statistics.compareSpatial(spatial(a), spatial(b))
const set = (values) => ({
  width: 64,
  height: 64,
  extentM: [1, 1],
  color: Float32Array.from({ length: 3 * 4096 }, (_, i) => values[Math.floor(i / 3)]),
  roughness: plane(() => 0.8),
})
const tone = (x, k = 8) => 0.5 + 0.25 * Math.cos((2 * Math.PI * k * x) / 64)
const a = plane((x) => tone(x))
function describe(b) {
  const report = material.compareMaterial(set(a), set(b))
  assert.equal(report.status, 'incomplete')
  const { colorTV, lumaEnergyTV } = report.diagnostics
  const { bands, variance } = spatial(b)
  assert.ok(Math.abs(variance - total(bands)) < 1e-9)
  return { colorTV, lumaEnergyTV, variance, high: total(bands.slice(16)), ...compare(a, b) }
}
const blur = material.processRaster(raster(a), [{ kind: 'blur', radius: 2, sigma: 1 }], {
  edge: 'repeat',
}).data
const change = {
  self: describe(a),
  offset: describe(a.map((v) => v + 0.125)),
  blur: describe(blur),
  wider: describe(plane((x) => tone(x, 4))),
  rotated: describe(plane((x, y) => tone(y))),
  translated: describe(plane((x) => tone(x + 2))),
}
assert.equal(change.self.powerRatio, 0)
// Point sampling on [0,1) at 64 Hz aliases 56 cycles to 8. Keep the physical support.
const alias = [64, 128].map((side) => {
  const sampled = (k) =>
    Float32Array.from({ length: side }, (_, i) => 0.5 + 0.25 * Math.cos((2 * Math.PI * k * i) / side))
  const low = sampled(8),
    high = sampled(56)
  return { side, maxDifference: Math.max(...low.map((v, i) => Math.abs(v - high[i]))) }
})
assert.equal(alias[0].maxDifference, 0)
assert.ok(Math.abs(alias[1].maxDifference - 0.5 * Math.cos(Math.PI / 8)) < 1e-7)
// Identical local differences are no longer recoverable if world values were first rounded.
const fine = [0, 0.001].map((v) => 1_000_000 + v)
assert.ok(fine[1] > fine[0] && Math.fround(fine[1]) === Math.fround(fine[0]))
assert.ok(change.offset.colorTV > 0 && change.offset.pass)
assert.ok(change.blur.variance < change.self.variance && !change.blur.pass)
assert.ok(change.rotated.powerRatio > 1.99 && change.wider.powerRatio > 1.99)
assert.ok(change.translated.powerRatio < 1e-7)
function noise(seed) {
  return a.map((value) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return value + (seed >>> 31 ? 1 : -1) / 16
  })
}
const seeds = [7, 17, 29, 47, 71].map((seed) => {
  const noisy = noise(seed)
  const { high, variance } = describe(noisy)
  assert.ok(high > change.self.high + 0.002)
  return { seed, high, variance }
})
// One outlying boundary column. Check the actual seam as well as the global spectrum.
const edge = plane((x, y) => 0.25 + 0.25 * (y % 2) + (x === 0 ? 0.25 : 0))
const clean = plane((x, y) => 0.25 + 0.25 * (y % 2))
const seam = (a) =>
  Array.from({ length: 64 }, (_, y) => Math.abs(a[y * 64] - a[y * 64 + 63])).reduce((a, b) => a + b) / 64
const discontinuity = { before: seam(clean), after: seam(edge), ...compare(clean, edge) }
assert.equal(discontinuity.after, 0.25)
assert.equal(discontinuity.before, 0)

// Two finite point sets with exactly the same multiset of displacement vectors.
// Uniqueness of all sums and differences is checked below.
const A = [
    [0, 2],
    [3, 0],
    [1, 2],
  ],
  B = [
    [2, 1],
    [3, 0],
    [0, 1],
    [2, 2],
  ]
const footprint = (sign) => {
  const m = plane(() => 0)
  for (const [x, y] of A) for (const [u, v] of B) m[16 + x + sign * u + 64 * (16 + y + sign * v)] = 1
  assert.equal(total(m), 12)
  return m
}
function coords(m) {
  return Array.from(m.keys())
    .filter((i) => m[i])
    .map((i) => [i % 64, i >> 6])
}
function differences(m) {
  const points = coords(m)
  return points.flatMap(([x, y]) => points.map(([u, v]) => [x - u, y - v])).sort()
}
function count(m, connectivity, edge = 'clamp') {
  const labels = material.processRaster(
    raster(m),
    [{ kind: 'components', threshold: 0.5, connectivity }],
    { edge },
  ).data
  return new Set(labels.filter((x) => x > 0)).size
}
const p = footprint(1),
  q = footprint(-1)
assert.deepEqual(differences(p), differences(q))
const collision = {
  ...compare(p, q),
  four: [count(p, 4), count(q, 4)],
  eight: [count(p, 8), count(q, 8)],
}
assert.deepEqual(collision.four, [2, 3])
assert.deepEqual(collision.eight, [1, 2])
assert.ok(collision.pass && collision.powerRatio < 1e-10 && collision.correlationAbs < 1e-10)
const bar = plane((x, y) => Number(y === 32 && x >= 20 && x <= 44))
const tee = plane((x, y) => Number((y === 32 && x >= 24 && x <= 40) || (x === 32 && y >= 24 && y < 32)))
const forks = [bar, tee].map((a) => catalog.network(a, 64, 64, 1 / 64, 1 / 64).branches)
assert.deepEqual(forks, [0, 1])
assert.ok(total(bar) === total(tee) && count(bar, 8) === count(tee, 8))
const ends = plane((x, y) => Number(y === 32 && (x === 0 || x === 63)))
assert.deepEqual([count(ends, 4), count(ends, 4, 'repeat')], [2, 1])
// Distances to the nearest occupied sample over the whole plane measure empty space.
function gaps(d) {
  const pts = plane((x, y) =>
    Number(x >= 8 && y >= 8 && (x - 8) % d === 0 && (y - 8) % d === 0 && x < 8 + 4 * d && y < 8 + 4 * d),
  )
  assert.equal(total(pts), 16)
  const dist = material.processRaster(raster(pts), [{ kind: 'distance', threshold: 0.5 }]).data
  return { count: total(pts), emptyDistanceM: total(dist) / dist.length }
}
const groups = [gaps(16), gaps(2)]
assert.ok(groups[1].emptyDistanceM > groups[0].emptyDistanceM * 2)
const patch = (x, width) => ({
  id: String(x),
  width,
  height: 64,
  x,
  y: 0,
  values: Float32Array.from(
    { length: width * 64 },
    (_, i) => a[x + (i % width) + 64 * Math.floor(i / width)],
  ),
})
const full = spatial(a),
  split = representation.statistics.spatial([patch(0, 27), patch(27, 37)])
assert.ok(representation.statistics.compareSpatial(full, split).pass)
assert.deepEqual(split.bands, full.bands)
assert.equal(split.pairs[0].count, 63 * 64)
assert.throws(() => representation.statistics.spatial([patch(0, 63)]))
assert.throws(() => representation.statistics.spatial([patch(0, 32), patch(31, 33)]))
console.log(JSON.stringify({ change, seeds, alias, discontinuity, collision, forks, groups }, null, 2))
