// Independent controls and public CPU paths. Run from the repository root.
import assert from 'node:assert/strict'
import * as field from 'everlight-engine/field'
// field.field is the separately exported 3D object in the field module.
import { vfx } from 'everlight-engine'
import * as representation from '@everlight/rendering/representation'
import * as features from '@everlight/rendering/features'
import * as deformation from '#deformation'

function take(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const close = (x, y, tolerance = 1e-12) => assert.ok(Math.abs(x - y) < tolerance, [x, y].join(' != '))
const space = field.space('Room', 'm')
const axis = field.axis(0, 1, 2)
const slice = field.compileField(field.scalarField(field.lattice(space, axis, axis), 'K', [1, 2, 4, 5]))
const base = { space: 'Room', origin: [0, 0, 0], step: [1, 1, 1], size: [2, 2, 2] }
const f = field.field.scalar({ ...base, unit: 'K', values: [0, 1, 2, 3, 3, 4, 5, 6] })
const cuts = [0, 0.5, 1].map((y) => field.field.sample(f, [0.5, y, 0.5]))
assert.deepEqual(cuts, [2, 3, 4])
const planeValue = take(slice.read(field.point(space, 0.5, 0.5))).value
assert.equal(planeValue, cuts[1])
assert.deepEqual(field.field.gradient(f, [0.5, 0.5, 0.5]), [1, 2, 3])

// Frozen u(x)=tent(x)/2. Compare a passive tracer with a conserved density.
const tent = (x) => 1 - Math.abs(x - 1)
const row = (unit, k) =>
  field.field.scalar({ ...base, size: [3, 2, 2], unit, values: Array(4).fill([0, k, 0]).flat() })
const vx = row('m/s', 0.5),
  zero = field.field.constant(vx, 0)
const tracer = field.field.advect(field.field.vector(vx, zero, zero), row('kg/m^3', 1), 1, 'reject')
const halves = [0, 1].map(
  (i) => field.field.integrate(tracer.field, { min: [i, 0, 0], max: [i + 1, 1, 1] }).value,
)
assert.deepEqual(halves, [0.25, 0.25])
const exactLeft = 0.5 * Math.exp(-1)
function upwind(n) {
  const dx = 1 / n,
    dt = dx
  let masses = Array.from({ length: 2 * n }, (_, i) => dx * tent((i + 0.5) * dx))
  for (let k = 0; k < n; k++) {
    const flux = [0, ...masses.map((m, i) => (dt * tent((i + 1) * dx) * 0.5 * m) / dx)]
    masses = masses.map((m, i) => m + flux[i] - flux[i + 1])
    assert.ok(masses.every((m) => m >= 0))
    close(
      masses.reduce((a, b) => a + b),
      1,
    )
  }
  const left = masses.slice(0, n).reduce((a, b) => a + b)
  return {
    n,
    left,
    right: masses.slice(n).reduce((a, b) => a + b),
    errorLeft: Math.abs(left - exactLeft),
  }
}
const refinement = [1, 2, 4, 8, 16, 32].map(upwind)
assert.ok(refinement.slice(1).every((r, i) => r.errorLeft < refinement[i].errorLeft))
const survey = { id: 'mist', basis: 'plot', direction: [0, -1, 0], measure: 'projected', band: '8m' }
const statistic = (values) =>
  representation.statistics.estimate(
    survey,
    values.map((coverage) => ({ weight: 1, coverage })),
  )
const left = statistic([1, 0]),
  right = statistic([0, 1])
assert.deepEqual(representation.statistics.encode(left), representation.statistics.encode(right))
assert.throws(() => representation.statistics.combine('both', [left, right]))
const coverage = representation.statistics.read(left).coverage
assert.equal(coverage, 0.5)
function particles(seed, count) {
  const plan = vfx.compileVfx(vfx.vfx('Dust', vfx.sparks('spray', count)))
  const shot = take(plan.spawn(vfx.emission(vfx.space('Cliff', 'm'), [1, 2, 3], [0, 1, 2], seed)))
  return take(shot.read(0.15)).layers[0].points
}
const points = particles(42, 8)
assert.equal(points.length, 8)
assert.deepEqual(points, particles(42, 8))
assert.deepEqual(points, particles(42, 64).slice(0, 8))
assert.notDeepEqual(points, particles(43, 8))
// Identity and history are not in the aggregate, even if an emitter can recreate a prefix.
const populations = [
  [
    { id: 'a', x: 0 },
    { id: 'b', x: 1 },
  ],
  [
    { id: 'b', x: 0 },
    { id: 'a', x: 1 },
  ],
]
const bins = (p) => [0, 1].map((x) => p.filter((e) => e.x === x).length)
assert.deepEqual(...populations.map(bins))
assert.notEqual(...populations.map((p) => p.find((e) => e.id === 'a').x))
// Two half-kilogram particles with equal total linear momentum but different kinetic energy.
const reducePair = (speeds) => ({
  mass: 1,
  momentum: 0.5 * (speeds[0] + speeds[1]),
  energy: 0.25 * (speeds[0] ** 2 + speeds[1] ** 2),
})
const pairs = [
  [-1, 1],
  [0, 0],
].map(reducePair)
assert.deepEqual(pairs, [
  { mass: 1, momentum: 0, energy: 0.5 },
  { mass: 1, momentum: 0, energy: 0 },
])

// A linear extinction field. Only the last incomplete cell contributes quadrature error.
const fog = field.field.scalar({ ...base, unit: '1/m', values: [0, 2, 0, 2, 0, 2, 0, 2] })
const fogErrors = [1, 2, 4, 8].map((n) => {
  const h = 1 / n
  const grid = representation.voxel.sample(fog, { origin: base.origin, size: [n, n, n], cellM: h }, 0)
  let worst = 0,
    flips = 0
  for (let k = 1; k <= 256; k++) {
    const s = k / 256
    const t = representation.voxel.integrate(
      grid,
      { origin: [0, 0.5, 0.5], direction: [1, 0, 0] },
      s,
    ).transmission
    assert.notEqual(t, null)
    const u = s - Math.floor(s / h) * h
    const exact = Math.exp(-s * s)
    close(-Math.log(t) - s * s, u * (h - u))
    worst = Math.max(worst, Math.abs(t - exact))
    if (t >= 0.7 !== exact >= 0.7) flips++
  }
  assert.ok(worst <= (h * h) / 4 + 1e-12)
  return { n, worst, flips, bound: (h * h) / 4 }
})

// Forced eviction and replay from an independent load record. No time passes between loads.
const load = { x: 0.16, z: 0.16, width: 0.16, length: 0.16, duration: 0.2, normalForce: 720 }
const apply = (cap, loads) => {
  const sand = new deformation.DeformationField({ material: 'sand', maxTiles: cap })
  for (const e of loads) sand.apply(e)
  return sand.heightAt(load.x, load.z)
}
const log = [load, { ...load, x: 0.48 }]
const kept = apply(2, log),
  evicted = apply(1, log)
const replay = apply(2, JSON.parse(JSON.stringify(log)))
assert.ok(kept < 0)
assert.equal(evicted, 0)
assert.equal(replay, kept)

// Illustrative thin projected attenuation layer. Its footprint translates 10 metres along X.
// The projection and the voxel integral use the engine, the translating mask is a control.
const map = (x) =>
  features.inspectCloudShadow({
    place: [0, 0, 0],
    capturedXZ: [x, 0],
    towardSun: [0.6, 0.8, 0],
    bottomM: 100,
    topM: 150,
    rangeM: 100,
  })
const current = map(75),
  repeated = map(0)
const transmittance = (x, drift) => {
  const sigma = Math.abs(x - 65 - drift) < 4 ? 1 : 0
  const volume = field.field.scalar({ ...base, unit: '1/m', values: Array(8).fill(sigma) })
  const grid = representation.voxel.sample(
    volume,
    { origin: base.origin, size: [2, 2, 2], cellM: 0.5 },
    0,
  )
  const t = representation.voxel.integrate(
    grid,
    { origin: [0, 0.5, 0.5], direction: [1, 0, 0] },
    1,
  ).transmission
  assert.notEqual(t, null)
  close(t, Math.exp(-sigma))
  return t
}
const cloud = {
  ray: transmittance(current.projectedXZ[0], 10),
  shadow: transmittance(current.sampledXZ[0], 10),
  stale: transmittance(current.sampledXZ[0], 0),
  wrapped: transmittance(repeated.sampledXZ[0], 10),
  double: transmittance(current.sampledXZ[0], 20),
}
close(cloud.ray, Math.exp(-1))
assert.deepEqual(cloud, { ray: cloud.ray, shadow: cloud.ray, stale: 1, wrapped: 1, double: 1 })
console.log(
  JSON.stringify(
    {
      cuts,
      planeValue,
      halves,
      exactLeft,
      refinement,
      coverage,
      pairs,
      fogErrors,
      prefix: points.length,
      kept,
      evicted,
      replay,
      cloud,
    },
    null,
    2,
  ),
)
