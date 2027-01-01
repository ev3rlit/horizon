import assert from 'node:assert/strict'
import test from 'node:test'
import { field } from 'everlight-engine/field'
import * as analysis from 'everlight-engine/observation/analysis'
import { analysis as observe, voxel } from '@everlight/rendering/representation'
const { domains } = analysis
function close(x: number | null | undefined, y: number) {
  assert.ok(x != null && Math.abs(x - y) < 1e-9, String(x) + ' vs ' + y)
}
const cube = {
  key: 'cube',
  positions: Array.from({ length: 8 }, (_, i) => [
    (i & 1) - 0.5,
    ((i >> 1) & 1) - 0.5,
    ((i >> 2) & 1) - 0.5,
  ]),
  corners: [
    5, 1, 3, 5, 3, 7, 0, 4, 6, 0, 6, 2, 6, 7, 3, 6, 3, 2, 0, 1, 5, 0, 5, 4, 4, 5, 7, 4, 7, 6, 1, 0, 2, 1,
    2, 3,
  ],
}
test('A21 / unit box / remove a face, split differently, reflect and occlude', () => {
  const ray = { origin: [0, 0, 0], direction: [1, 0, 0] }
  const a = domains.surface(cube, {
    unit: 'm',
    rays: [ray, { ...ray, occluded: true }, { origin: [4, 4, 4], direction: [1, 0, 0] }],
    mirror: { normal: [1, 0, 0], offset: 0 },
  })
  close(a.area, 6)
  close(a.volume, 1)
  close(a.symmetry?.chamfer, 0)
  close(a.meanAbsoluteDihedralCurvature, Math.PI / 2)
  assert.deepEqual(a.centroid, [0, 0, 0])
  assert.equal(a.complexity.triangles, 12)
  assert.equal(a.rays![0].thickness, 1)
  assert.equal(a.rays![1].thickness, null)
  assert.equal(a.rays![2].silhouette, false)
  const open = domains.surface({ ...cube, corners: cube.corners.slice(6) }, { unit: 'm', rays: [ray] })
  close(open.area, 5)
  assert.equal(open.volume, null)
  assert.equal(open.rays![0].status, 'need')
  const b = domains.surface(
    { ...cube, corners: [5, 1, 7, 1, 3, 7, ...cube.corners.slice(6)] },
    { unit: 'm' },
  )
  assert.deepEqual(a.centroid, b.centroid)
  for (const { normal, area } of b.normals) {
    close(Math.hypot(...normal), 1)
    close(area, 0.5)
  }
  close(b.area, 6)
  close(b.volume, 1)
  const d = domains.pointDistance([[0], [1]], [[0], [2]])
  close(d.chamfer, 0.5)
  close(d.hausdorff, 1)
  assert.throws(() => domains.pointDistance([[0]], []))
})
const velocity = (n: number) => {
  function scalar(f: (x: number, y: number, z: number) => number) {
    return field.scalar({
      space: 'test',
      origin: [0, 0, 0],
      step: [1, 1, 1],
      size: [n, n, n],
      unit: 'm/s',
      values: Array.from({ length: n ** 3 }, (_, i) =>
        f(i % n, Math.floor(i / n) % n, Math.floor(i / n / n)),
      ),
    })
  }
  return field.vector(
    scalar((_, y) => -y),
    scalar((x) => x),
    scalar((_, _y, z) => z),
  )
}
test('A22 / four voxel states / observed support, volume bounds and unmeasured density', () => {
  const b = voxel.block({
    size: [4, 1, 1],
    cellM: 0.5,
    origin: [0, 0, 0],
    states: [voxel.occupied, voxel.empty, voxel.unknown, voxel.unavailable],
  })
  const v = observe.volume(b)
  close(v.knownFraction, 0.5)
  assert.deepEqual(v.bounds, [0.25, 0.75])
  assert.equal(v.density, null)
  close(v.boundaryArea, 0.25)
  const l = v.slice(0).pin()
  try {
    const w = l.read([
      [0, 0],
      [4, 1],
    ])
    assert.deepEqual([...w.validity], [1, 1, 2, 3])
    assert.deepEqual([...w.weights!], [0.125, 0.125, 0.125, 0.125])
  } finally {
    l.release()
  }
  const measured = observe.volume(
    voxel.block({ size: [2, 1, 1], cellM: 2, origin: [0, 0, 0], density: [0, 2] }),
  )
  close(measured.density?.mean, 1)
  close(measured.meanJump, 1)
  assert.equal(
    observe.volume(
      voxel.block({ size: [1, 1, 1], cellM: 1, origin: [0, 0, 0], states: [voxel.unknown] }),
    ).knownFraction,
    null,
  )
})

test('A22 / linear velocity, finite field and particles / mask dependencies, mass and precision', async () => {
  const flow = velocity(3)
  const report = domains.vectorSample(flow, [1, 1, 1])!
  assert.deepEqual(report.jacobian, [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ])
  assert.deepEqual(report.curl, [0, 0, 2])
  close(report.divergence, 1)
  close(field.divergence(flow, [1, 1, 1]), report.divergence)
  assert.deepEqual(field.curl(flow, [1, 1, 1]), report.curl)
  const validity = new Uint8Array(27).fill(1)
  validity[12] = 0
  assert.equal(domains.vectorSample(flow, [1, 1, 1], validity), null)
  assert.equal(domains.vectorSample(flow, [1, 1, 0]), null)
  const slice = domains.vectorSlice(flow, 1)
  close(slice.coherence, 1)
  const wind = domains.vectorSlice(flow, 1, validity)
  const p = analysis.input('flow', { quantity: 'derivative', unit: 'm/s/m' })
  const plan = analysis.compile(analysis.request(analysis.profile({ mean: analysis.moments(p) })))
  assert.ok(plan.ok)
  const complete = await analysis.execute(plan.value, { flow: slice.vorticity })
  const incomplete = await analysis.execute(plan.value, { flow: wind.divergence })
  assert.ok(complete.ok && incomplete.ok)
  close(complete.value.features.mean.value, 2)
  assert.equal(incomplete.value.features.mean.state, 'undefined')
  const particles = domains.particles([0, 0, 0, 2, 0, 0], [1, 3])
  close(particles.center[0], 1.5)
  close(domains.particles([0, 0, 0, 2, 0, 0]).center[0], 1)
  assert.throws(() => domains.particles([0, 0, 0, 2, 0, 0], [1, -1]))
  const d = domains.turbulence(velocity(4))
  close(d.energy, (3 * (16 - 1)) / 12 / 2)
  assert.equal(d.modes[0], 0)
  assert.throws(() => domains.turbulence(flow), /fourier.length/)
  let calls = 0
  const bounded = { value: 1, error: 0.25, revision: 7 }
  assert.deepEqual(
    domains.refine(bounded, 1, () => {
      calls++
      return { ...bounded, error: 0.01 }
    }),
    { state: 'need', reason: 'precision', reads: 1 },
  )
  assert.equal(calls, 1)
  assert.throws(() => domains.refine(bounded, 1, () => ({ ...bounded, revision: 8 })))
  assert.equal(
    domains.refine(bounded, 0, () => {
      throw Error('extra read')
    }).reads,
    0,
  )
})

test('A23 / optical intervals / reverse order, change solid angle and lose direction', () => {
  const segments = [
    { id: 'smoke', light: 1, transmission: 0.5 },
    { id: 'haze', light: 4, transmission: 0.25 },
  ]
  const ray = { segments, solidAngle: 1, direction: [1, 0, 0] as const, shadow: 0.25 }
  const result = observe.radiance([ray, { ...ray, segments: segments.toReversed() }], 'radiance')
  assert.equal(result.state, 'ok')
  assert.deepEqual(
    result.samples.map((s) => s.light),
    [3, 4.25],
  )
  assert.deepEqual(
    result.samples.map((s) => s.transmission),
    [0.125, 0.125],
  )
  const multi = observe.radiance([ray, { ...ray, direction: [-1, 0, 0], solidAngle: 3 }], 'radiance')
  assert.equal(multi.state, 'ok')
  close(multi.energy, 12)
  close(multi.direction?.[0], -0.5)
  close(multi.shadow?.mean, 0.25)
  assert.equal(observe.radiance([ray], 'display').state, 'need')
  assert.equal(observe.radiance([{ ...ray, direction: undefined }], 'radiance').state, 'need')
  assert.throws(() => observe.radiance([{ ...ray, solidAngle: -1 }], 'radiance'))
})
test('A23 / linear independent layers / mask invalid sky and decline display-space closure', () => {
  const values = (v: number) => new Float32Array(27).fill(v)
  const film = { total: values(3), direct: values(1), emission: values(1), indirect: values(1) }
  const options = {
    width: 3,
    height: 3,
    surface: new Uint8Array(9).fill(1),
    independent: true,
    linear: true,
    lights: 3,
    volume: 2,
  }
  const observed = observe.illumination(film, options)
  assert.equal(observed.state, 'ok')
  close(observed.closure, 0)
  close(observed.dynamicRange, 1)
  close(observed.lightDensity, 1.5)
  close(observed.luminance.mean, 3)
  close(observed.variation.mean, 0)
  close(observed.chromaticity[0]?.[0], 1 / 3)
  film.total[0] = 50
  options.surface[0] = 0
  const masked = observe.illumination(film, { ...options, independent: false })
  assert.equal(masked.state, 'ok')
  assert.equal(masked.closure, null)
  close(masked.luminance.mean, 3)
  assert.equal(observe.illumination(film, { ...options, linear: false }).state, 'need')
})
test('A22 / co-located fields and tensors / compare measured components and reject a changed frame', () => {
  const flow = velocity(3)
  const reversed = field.vector(flow[1], flow[0], flow[2])
  const tensor = domains.tensorSample([flow, reversed, flow], [1, 1, 1])
  assert.deepEqual(tensor.values, [
    [-1, 1, 1],
    [1, -1, 1],
    [-1, 1, 1],
  ])
  assert.equal(tensor.trace, -1)
  assert.equal(tensor.determinant, 0)
  close(domains.fieldInteraction(flow, 0, 1).correlation, 0)
  close(domains.fieldInteraction(flow, 1, 1).correlation, 1)
  const changed = flow.map((x) => field.scalar({ ...x, space: 'different' }))
  assert.throws(
    () =>
      domains.tensorSample([flow, field.vector(changed[0], changed[1], changed[2]), flow], [1, 1, 1]),
    /domain/,
  )
})
