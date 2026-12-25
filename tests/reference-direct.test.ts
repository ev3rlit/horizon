import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bvh } from '../packages/reference/src/bvh'
import { empty } from '../packages/reference/src/fixtures'
import { trace, counters, type Mode } from '../packages/reference/src/integrator'
import { emitterPdf, solidAnglePdf } from '../packages/reference/src/lights'
import { black, type Ray, type Vec } from '../packages/reference/src/math'
import { sampleKey } from '../packages/reference/src/sampler'
import { defineScene, type Scene, type SceneInput } from '../packages/reference/src/scene'
import { chooseLight, spatialLights } from '../packages/reference/src/spatial'

const floor: SceneInput = {
  ...empty().data,
  environment: black,
  vertices: [
    [-5, 0, -5],
    [-5, 0, 5],
    [5, 0, 5],
    [5, 0, -5],
  ],
  triangles: [
    { indices: [0, 1, 2], material: 0 },
    { indices: [0, 2, 3], material: 0 },
  ],
  materials: [[0.6, 0.6, 0.6]],
}
const rectangle = {
  corner: [-1, 1, -1],
  u: [2, 0, 0],
  v: [0, 0, 2],
  radiance: [2, 1, 0.5],
} as const
const ray: Ray = { origin: [0, 0.25, 0], direction: [0, -1, 0] }
function measure(scene: Scene, mode: Mode, spp = 8192, seed = 8, primary = ray) {
  const tree = bvh(scene.faces)
  const stats = counters()
  const sum = [0, 0, 0]
  for (let s = 0; s < spp; s++) {
    const c = trace(scene, tree, primary, sampleKey(seed, 0, s), mode, stats)
    for (let k = 0; k < 3; k++) sum[k] += c.direct[k] + c.indirect[k] + c.emission[k]
  }
  return sum.map((v) => v / spp)
}

// Independent Cartesian quadrature. Two parallel patches, unit separation:
// dL = rho * Le / (pi * (1 + x^2 + z^2)^2) dx dz.
function quadrature(n: number) {
  let sum = 0
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const x = ((i + 0.5) * 2) / n - 1,
        z = ((j + 0.5) * 2) / n - 1
      sum += 1 / (1 + x * x + z * z) ** 2
    }
  return (0.6 * sum * (2 / n) ** 2) / Math.PI
}

test('Direct lighting matches independent integration without double-counting BSDF hits', () => {
  const scene = defineScene({ ...floor, lights: [rectangle] })
  const factor = quadrature(512)
  assert.ok(Math.abs(factor - quadrature(256)) < 1e-5)
  for (const mode of ['direct', 'path'] as const) {
    const values = measure(scene, mode, 32768)
    values.forEach((v, k) =>
      assert.ok(Math.abs(v / (rectangle.radiance[k] * factor) - 1) < 0.01, mode + ' ' + v),
    )
  }
  const light = scene.lights[0]
  assert.equal(solidAnglePdf(light, 1, 4, 0.5), 2)
  assert.equal(solidAnglePdf(light, 2, 4, 0.5), 1)
  assert.equal(solidAnglePdf(light, 1, 4, -0.5), 0)
})

test('Doubling radiance doubles illumination. Back faces, switch-off and full blockage are black', () => {
  const lit = (radiance: Vec) => defineScene({ ...floor, lights: [{ ...rectangle, radiance }] })
  const values = measure(lit([2, 1, 0.5]), 'direct', 1024)
  assert.deepEqual(
    measure(lit([4, 2, 1]), 'direct', 1024),
    values.map((x) => 2 * x),
  )
  assert.deepEqual(measure(lit(black), 'direct', 512), black)
  const reversed = { ...rectangle, u: rectangle.v, v: rectangle.u }
  assert.deepEqual(measure(defineScene({ ...floor, lights: [reversed] }), 'direct', 512), black)
  const blocked = defineScene({
    ...floor,
    vertices: [...floor.vertices, [-2, 0.5, -2], [-2, 0.5, 2], [2, 0.5, 2], [2, 0.5, -2]],
    triangles: [
      ...floor.triangles,
      { indices: [4, 5, 6], material: 0 },
      { indices: [4, 6, 7], material: 0 },
    ],
    lights: [rectangle],
  })
  assert.ok(measure(blocked, 'direct').every((x) => Math.abs(x) < 1e-7))
})

test('An emitter is opaque and visible at full radiance only from the front', () => {
  const scene = defineScene({ ...floor, lights: [rectangle] })
  assert.deepEqual(
    measure(scene, 'path', 1, 4, { origin: [0, 0.5, 0], direction: [0, 1, 0] }),
    rectangle.radiance,
  )
  assert.deepEqual(measure(scene, 'path', 1, 4, { origin: [0, 1.5, 0], direction: [0, -1, 0] }), black)
})

test('Lambert black, 18% grey and white under a unit environment', () => {
  for (const rho of [0, 0.18, 1]) {
    const scene = defineScene({ ...floor, materials: [[rho, rho, rho]], environment: [1, 1, 1] })
    for (const mode of ['direct', 'path'] as const) {
      const values = measure(scene, mode, 1024)
      assert.ok(values.every((v) => Math.abs(v - rho) < 1e-12))
    }
  }
})

test('Splitting a rectangle does not change its radiance or the combined light-selection PDF', () => {
  const pair = defineScene({
    ...floor,
    lights: [
      { ...rectangle, u: [1, 0, 0] },
      { ...rectangle, corner: [0, 1, -1], u: [1, 0, 0] },
    ],
  })
  const observed = measure(pair, 'direct', 32768, 43)
  assert.ok(Math.abs(observed[0] / (2 * quadrature(512)) - 1) < 0.01)
})

test('Unequal emitters use the spatial selection probability in both MIS directions', () => {
  const left = [12, 3, 0.5] as const,
    right = [0.12, 1.1, 2.5] as const
  const scene = defineScene({
    ...floor,
    lights: [
      { ...rectangle, u: [1, 0, 0], radiance: left },
      { ...rectangle, corner: [0, 1, -1], u: [1, 0, 0], radiance: right },
    ],
  })
  const tree = bvh(scene.faces),
    stats = counters(),
    table = spatialLights(scene)
  const row = table([0, 0, 0])
  assert.ok(row[1] > 0.55 && row[1] < 0.98)
  assert.equal(chooseLight(row, 0), 0)
  assert.equal(chooseLight(row, row[1]), 1)
  assert.ok(Math.abs(emitterPdf(scene, 0, 2, 1, row) + emitterPdf(scene, 1, 2, 1, row) - 1) < 1e-12)
  const spp = 65536,
    sum = [0, 0, 0]
  for (let i = 0; i < spp; i++) {
    const p = trace(scene, tree, ray, sampleKey(71, 0, i), 'path', stats, table)
    for (let k = 0; k < 3; k++) sum[k] += p.direct[k]
  }
  // Each half covers exactly half of the independent integral by symmetry.
  const factor = quadrature(512) / 2
  for (let k = 0; k < 3; k++)
    assert.ok(Math.abs(sum[k] / spp / ((left[k] + right[k]) * factor) - 1) < 0.01)
})

test('The light cache retains positive probabilities across cells and falls back to uniform in darkness', () => {
  const pair = (radiance: Vec) =>
    defineScene({
      ...floor,
      lights: [
        { ...rectangle, radiance },
        { ...rectangle, corner: [18, 1, -1], radiance },
      ],
    })
  const table = spatialLights(pair([1, 1, 1]))
  const row = table([0, 0, 0]),
    copy = row.slice()
  assert.ok(row[1] > 0.9 && row[1] < 1)
  assert.ok(table([19, 0, 0])[1] < 0.1)
  for (let i = 0; i < 10000; i++) table([i % 96, Math.floor(i / 96), 2])
  assert.deepEqual(row, copy)
  assert.deepEqual(table([0, 0, 0]), copy)
  assert.deepEqual([...spatialLights(pair(black))([0, 0, 0])], [0, 0.5, 1])
  assert.throws(() => spatialLights(empty()), /No lights/)
})
