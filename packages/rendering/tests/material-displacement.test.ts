import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bakeMaterial,
  restoreMaterial,
  field,
  surface,
  materialSource,
  materialPrimitives,
  applyMaterialCalibration,
  materialSamples,
  calibratedSurface,
  materialBake,
  type MaterialCalibration,
} from '../src/features/material'

const grid = { width: 32, height: 24, extentM: [0.24, 0.18] as const }
const base = surface.of({
  color: [0.2, 0.4, 0.1],
  roughness: 0.36,
  metallic: 0.25,
  occlusion: 0.81,
  relief: field.remap(field.noise({ size: 0.052, seed: 57 }), [-1, 1]),
  depth: 0.007,
})
const band = field.remap(field.noise({ size: 0.035, seed: 12 }), [-1, 1])
const near = (a: number, b: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`)
test('signed displacement composes in metres and transforms both derivatives with the same coefficients', () => {
  const options = { gain: 0.46, amplitudeM: 0.035, datumM: -0.02 }
  const displaced = surface.displace(base, band, options)
  const a = bakeMaterial(base, grid),
    b = bakeMaterial(surface.of({ relief: band, depth: 2 }), grid),
    c = bakeMaterial(displaced, grid)
  assert.deepEqual(a.planes[0], c.planes[0])
  assert.deepEqual(a.planes[1], c.planes[1])
  for (let i = 0; i < grid.width * grid.height; i++) {
    const x = restoreMaterial(a, i),
      y = restoreMaterial(b, i),
      z = restoreMaterial(c, i)
    near(
      z.heightM - z.depth / 2,
      (x.heightM - x.depth / 2) * options.gain + (y.heightM - 1) * options.amplitudeM + options.datumM,
    )
    for (const j of [0, 1]) near(z.slope[j], x.slope[j] * options.gain + y.slope[j] * options.amplitudeM)
    assert.ok(z.relief >= 0 && z.relief <= 1)
  }
  assert.equal(materialBake('shape', displaced, { ...grid, mode: 'bake' }).planes.length, 4)
  const flat = restoreMaterial(
    bakeMaterial(surface.displace(base, 0.5, { gain: 0, amplitudeM: 0 }), grid),
    0,
  )
  assert.equal(flat.heightM, 0)
  assert.equal(flat.depth, 0)
  assert.throws(() => surface.displace(base, band, { amplitudeM: -0.01 }))
})
test('subpixel variance survives rescaling and signed vertical offsets cannot introduce tilt', () => {
  const a = surface.of({
    relief: field.remap(field.fbm({ size: 0.002, octaves: 3, seed: 97 }), [-1, 1]),
    depth: 0.0006,
  })
  const before = restoreMaterial(bakeMaterial(a, grid), 0)
  const moved = restoreMaterial(
    bakeMaterial(surface.displace(a, 0.5, { gain: 2, amplitudeM: 0, datumM: 0.09 }), grid),
    0,
  )
  assert.ok(before.lost > 0)
  near(moved.lost, before.lost * 4, 0.00001)
  near(moved.slope[0], before.slope[0] * 2)
  near(moved.slope[1], before.slope[1] * 2)
})
test('the editable calibration bridge matches frozen value transfers without changing surface geometry', () => {
  const fit: MaterialCalibration = {
    luminance: [
      [0, 0],
      [0.26, 0.17],
      [1, 0.8],
    ],
    roughness: [
      [0, 0.12],
      [0.44, 0.5],
      [1, 1],
    ],
    saturation: 0.7,
    gains: [0.9, 1.04, 1.01],
    warnings: [],
  }
  const sample = bakeMaterial(base, grid)
  const expected = applyMaterialCalibration(materialSamples(sample, grid.extentM), fit)
  const actual = bakeMaterial(calibratedSurface(base, fit), grid)
  const restored = restoreMaterial(actual, 0)
  for (let i = 0; i < 3; i++) near(restored.color[i], expected.color[i])
  near(restored.roughness, expected.roughness[0])
  assert.deepEqual(actual.planes.slice(2), sample.planes.slice(2))
  const library = materialSource({ functions: materialPrimitives })
  const { warnings, ...coefficients } = fit
  const resolve = (f: typeof coefficients) =>
    library.resolve({
      id: 'band',
      body: {
        version: 1,
        compose: [
          { use: 'surface@1', options: { as: 'base', color: [0.2, 0.4, 0.1], roughness: 0.36 } },
          {
            use: 'displace@1',
            options: {
              as: 'step',
              from: { ref: 'base', port: 'value' },
              amplitudeM: 0.0001,
              amount: 0.6,
            },
          },
          {
            use: 'calibrate@1',
            options: { as: 'finish', from: { ref: 'step', port: 'value' }, fit: f },
          },
        ],
      },
      out: { ref: 'finish', port: 'value' },
    })
  assert.ok(resolve(coefficients).ok)
  assert.equal(
    resolve({
      ...coefficients,
      luminance: [
        [0.5, 0.4],
        [0.5, 0.6],
      ],
    }).ok,
    false,
  )
  assert.equal(
    resolve({
      ...coefficients,
      roughness: [
        [0, 0.9],
        [1, 0.2],
      ],
    }).ok,
    false,
  )
})

test('a linear tint can target a second pigment without re-authoring the finish or coverage', () => {
  const library = materialSource({ functions: materialPrimitives })
  const ref = (ref: string) => ({ ref, port: 'value' })
  const resolve = (gain: number | ReturnType<typeof ref>, toward?: string, amount = 'weight') =>
    library.resolve({
      id: 'powder',
      body: {
        version: 1,
        compose: [
          { use: 'number@1', options: { as: 'weight', value: 0.25 } },
          {
            use: 'pigment@1',
            options: {
              as: 'dust',
              mask: ref('weight'),
              dark: [0.8, 0.5, 0.05],
              light: [0.8, 0.5, 0.05],
            },
          },
          {
            use: 'surface@1',
            options: {
              as: 'tile',
              color: [0.2, 0.4, 0.1],
              roughness: 0.36,
              metallic: 0.16,
              occlusion: 0.9,
              relief: ref('weight'),
              depthM: 0.003,
            },
          },
          {
            use: 'tint@1',
            options: { as: 'paint', from: ref('tile'), gain, ...(toward && { toward: ref(toward) }) },
          },
          {
            use: 'displace@1',
            options: { as: 'disabled', from: ref('paint'), amount: ref(amount), amplitudeM: 0 },
          },
        ],
      },
      out: ref('disabled'),
    })
  const sample = (g: number | ReturnType<typeof ref>, toward?: string) => {
    const result = resolve(g, toward)
    if (!result.ok) assert.fail(JSON.stringify(result.error))
    return bakeMaterial(result.value.surface, grid)
  }
  const original = sample(1)
  const mixed = sample(ref('weight'), 'dust')
  assert.deepEqual(mixed.planes.slice(1), original.planes.slice(1))
  assert.deepEqual(sample(0.25, 'dust').planes, mixed.planes)
  assert.deepEqual(sample(ref('weight')).planes, sample(0.25).planes)
  assert.deepEqual(sample(1, 'dust').planes, original.planes)
  for (const [j, expected] of [0.65, 0.475, 0.0625, 1].entries()) near(mixed.planes[0][j], expected)
  assert.equal(resolve(1.01, 'dust').ok, false)
  assert.equal(resolve(ref('dust'), 'dust').ok, false)
  assert.equal(resolve(0.1, 'weight').ok, false)
  // A disabled layer must still validate every connection.
  assert.equal(resolve(1, undefined, 'dust').ok, false)
})
