// Independent scalar oracles. Repeat the radiometric checks per linear RGB channel on device.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)))
const { physics: p, unit } = json('cases.json')
const obs = json('observations.json')
const ref = json('../../evidence/01/reference/results.json')
assert.deepEqual(
  [ref.seconds, ref.travel, ref.seeds, ref.samples],
  [obs.still.time, obs.still.travel, unit.seeds, unit.spp],
)
let paths = 0
const splits = {}
for (const [i, v] of ref.views.entries()) {
  const row = obs.views[i + 2]
  assert.deepEqual(
    [v.frame.sourceKey, v.frame.viewKey, v.size],
    [row.source[0], row.stillView[0], row.size],
  )
  assert.notEqual(v.production.viewKey, v.frame.viewKey)
  let pixels = 0
  for (const [roi, [, , width, height]] of Object.entries(row.roi)) {
    assert.equal(width * height, v.comparison[roi].pixels)
    pixels += width * height
    splits[row.id + '.' + roi] = v.comparison[roi].splitIndirect
  }
  assert.deepEqual(
    v.records.map((r) => [r.seed, r.paths]),
    unit.seeds.map((seed) => [seed, pixels * unit.spp]),
  )
  paths += pixels * unit.spp * unit.seeds.length
}
assert.equal(paths, 6520832)
assert.equal(Object.keys(splits).length, 9)
assert.deepEqual(
  Object.values(unit.score)
    .flat()
    .map((key) => Math.round(10000 * splits[key])),
  [4140, 1334, 1532],
)
const pi = Math.PI
const close = (v, r, e = 1e-8) => assert.ok(Math.abs(v - r) <= e, JSON.stringify([v, r, e]))
// Integrate over a sphere parameterized by y and azimuth, independently of cube projection.
const [h, z] = p.gradient
for (const ny of [-1, -0.5, 0, 0.5, 1]) {
  const theta = Math.acos(ny)
  let sky = 0,
    constant = 0
  for (let i = 0; i < 256; i++) {
    const y = (i + 0.5) / 128 - 1
    for (let j = 0; j < 512; j++) {
      const x = Math.sqrt(1 - y * y) * Math.cos((2 * pi * (j + 0.5)) / 512)
      const weight = (Math.max(0, x * Math.sin(theta) + ny * y) * 4 * pi) / (256 * 512)
      constant += weight
      sky += weight * (h + (z - h) * Math.max(0, y))
    }
  }
  close(constant, pi, pi * 0.001)
  close(sky, pi * h + (((z - h) * 2) / 3) * (Math.sin(theta) + (pi - theta) * ny), 0.001)
}
// Zonal SH response of a +Y impulse, reconstructed with l=0,1,2 convolution factors.
const sh = (cos) => 0.25 + 0.5 * cos + ((5 / 16) * (3 * cos * cos - 1)) / 2
close(sh(1), 1.0625)
close(sh(0), 0.09375)
close(sh(-1), 0.0625)
const uniform = (v) => Math.abs(v / pi - 1) <= p.tolerance
assert.ok(uniform(pi * 1.019) && !uniform(pi * pi))
const moments = [p.mean / p.radius, p.second / p.radius ** 2]
close(moments[0] * p.radius, p.mean)
close(moments[1] * p.radius ** 2, p.second)
const visibility = (kind, r, mean = p.mean, q = p.second) => {
  if (kind === 'unknown' || kind === 'inside' || r > p.radius || q < mean ** 2 - 1e-6) return 0
  if (kind === 'open' || r <= mean + p.epsilonM) return 1
  const variance = Math.max(q - mean ** 2, p.epsilonM ** 2)
  return variance / (variance + (r - mean) ** 2)
}
assert.equal(visibility('unknown', 10), 0)
assert.equal(visibility('open', 10), 1)
assert.equal(visibility('open', 129), 0)
assert.equal(visibility('inside', 10), 0)
assert.equal(visibility('hit', 60), 1)
assert.ok(visibility('hit', 66) < 0.001)
assert.equal(visibility('hit', 60, 10, 3), 0)
function wall(closed, open, noise) {
  return open <= noise ? 'insufficient' : closed <= 0.05 * open ? 'pass' : 'leak'
}
assert.equal(wall(...p.wall), 'pass')
assert.equal(wall(0.051, 1, 0.01), 'leak')
assert.equal(wall(0, 0.01, 0.01), 'insufficient')
// The local estimate replaces the fallback once. The specular slot alone is premultiplied.
function shade(sky, local, confidence, nearWeighted, coverage, skyReflection, emission) {
  return (
    sky * (1 - confidence) +
    local * confidence +
    nearWeighted +
    (1 - coverage) * skyReflection +
    emission
  )
}
assert.equal(shade(12, 0, 0, 0, 0, 4, 1), 17)
assert.equal(shade(12, 8, 0.25, 3, 0.5, 4, 1), 17)
assert.equal(shade(12, 8, 1, 6, 1, 4, 1), 15)
// Each ROI holds a fixed list of luminance tuples [A,B,R1,R2]. Sum before dividing.
function region(pixels) {
  assert.ok(pixels.length)
  let signal = 0,
    aError = 0,
    bError = 0,
    split = 0
  for (const [a, b, x, y] of pixels) {
    assert.ok([a, b, x, y].every((v) => Number.isFinite(v) && v >= 0))
    const r = (x + y) / 2
    signal += Math.abs(r)
    aError += Math.abs(a - r)
    bError += Math.abs(b - r)
    split += Math.abs(x - y)
  }
  const den = Math.max(signal, unit.epsilon * pixels.length)
  return { base: aError / den, next: bError / den, noise: split / den, signal }
}
const median = (values) => {
  const v = [...values].sort((a, b) => a - b)
  return (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2
}
function decide(regions) {
  if (regions.some((r) => r.next > Math.max(r.base, r.noise) + 1e-12)) return 'regression'
  if (regions.every((r) => r.base <= r.noise || r.signal === 0)) return 'inconclusive'
  return median(regions.map((r) => r.next)) <= median(regions.map((r) => r.base)) * 0.8 + 1e-12
    ? 'pass'
    : 'short'
}
const q = json('cases.json').quality
assert.deepEqual(
  Object.values(q).map((row) => decide([region([row])])),
  ['pass', 'pass', 'short', 'inconclusive', 'regression'],
)
assert.equal(decide([region([[0, 0.001, 0, 0]])]), 'regression')
assert.equal(decide([region([[1, 0, 0, 0]])]), 'inconclusive')
assert.equal(decide([region([q.good]), region([q.regression])]), 'pass')
assert.equal(decide([region([[0, 2, 2, 2]]), region([q.noisy])]), 'regression')
close(
  region([
    [1, 1, 2, 2],
    [0, 0, 0, 0],
  ]).base,
  0.5,
)
assert.throws(() => region([[1, NaN, 2, 2]]))
assert.throws(() => region([]))
console.log(
  'H3/H4: analytic sky, SH orientation, visibility, contribution, noise and saved ROI metadata verified.',
  paths,
  'archived paths. No new samples.',
)
