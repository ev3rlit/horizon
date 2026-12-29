import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compilePlan } from '../src/index'
import { setup, run } from './host-kit'
import { createRaster } from '../src/features/field'
import { surface } from '../src/features/material/surface'
import { print } from '../src/features/material/node'
import {
  createSurfaceState,
  advanceSurfaceState,
  snapshotSurfaceState,
  restoreSurfaceState,
  surfaceStateMask,
  reactSurface,
  propagateSurfaceDamage,
  checkOpticalEnergy,
  materialOpticalPass,
  evaluateMaterialOptics,
  scatteringWeights,
  opticalSurface,
  type OpticalLayer,
} from '../src/features/material/runtime'
import { color, documentOf, pass, write, show, webgl, webgpu } from './graph-fixtures'

const chart = (values: number[]) =>
  createRaster(
    { columns: values.length, rows: 2, spacing: 1, origin: [0, 0] },
    Float32Array.from([...values, ...values]),
  )

test('Committed diffusion, pause and resume preserve repeat seams, pending events and total mass', () => {
  const initial = createSurfaceState(chart([1, 0, 0, 0]), {
    seed: 77,
    pending: [{ id: 0, tick: 100, cell: 0, kg: 5 }],
  })
  const step = { tick: 1, dt: 1, diffusion: 0.125, capacity: 1, edge: 'repeat' } as const
  let state = advanceSurfaceState(initial, step)
  assert.deepEqual([...state.amount.data.slice(0, 4)], [0.75, 0.125, 0, 0.125])
  assert.equal(state.massKg, 2)
  assert.equal(initial.amount.data[0], 1)
  assert.equal(advanceSurfaceState(state, step), state)
  assert.throws(() => advanceSurfaceState(state, { ...step, tick: 5 }))
  assert.throws(() => advanceSurfaceState(state, { ...step, tick: 2, diffusion: 10, maxSubsteps: 1 }))
  let other = state
  for (let tick = 2; tick <= 128; tick++) {
    const next = { ...step, tick, diffusion: 0.35, rain: 0.04, evaporation: 0.01, drainage: 0.004 }
    state = advanceSurfaceState(state, next)
    if (tick === 64) other = restoreSurfaceState(JSON.parse(JSON.stringify(snapshotSurfaceState(other))))
    other = advanceSurfaceState(other, next)
    assert.ok(state.amount.data.every((v) => v >= 0 && v <= 1))
    assert.deepEqual(state.amount.data, other.amount.data)
  }
  assert.equal(state.pending.length, 0)
  assert.ok(state.outflowKg > 5)
  assert.ok(
    Math.abs(state.initialKg + state.inflowKg - state.outflowKg - state.massKg) /
      (state.initialKg + state.inflowKg) <=
      1e-4,
  )
  assert.deepEqual(snapshotSurfaceState(state), snapshotSurfaceState(other))
  assert.throws(() => restoreSurfaceState({ ...snapshotSurfaceState(state), massKg: 0 }))
  assert.equal(surfaceStateMask(state, 2).data[0], 0.5)
})

test('Irregular seam flux integrates real area and disconnected faces stay isolated', () => {
  const initial = createSurfaceState(chart([1, 0]), {
    metric: {
      areasM2: [1, 2, 1, 3],
      faces: [{ a: 0, b: 3, lengthM: 1, distanceM: 1 }],
    },
  })
  const step = { tick: 1, diffusion: 0.375, dt: 1, capacity: 1 }
  const once = advanceSurfaceState(initial, step)
  assert.deepEqual([...once.amount.data], [0.625, 0, 1, 0.125])
  assert.equal(once.massKg, initial.massKg)
  assert.throws(() => advanceSurfaceState(initial, { ...step, edge: 'repeat' }))
  assert.throws(() => advanceSurfaceState(initial, { ...step, rain: -1 }))
  assert.throws(() => createSurfaceState(initial.amount, { metric: { areasM2: [1], faces: [] } }))
})

test('Reaction conserves two species and crack fronts stop at committed joints', () => {
  const source = chart([1, 0, 0, 0, 0]),
    empty = chart([0, 0, 0, 0, 0])
  const result = reactSurface(source, empty, {
    rate: Math.log(2),
    dt: 1,
    diffusion: [0.125, 0],
    iterations: 1,
  })
  assert.equal(result.reagent.data[0], 0.4375)
  assert.deepEqual(result.product.data, result.reagent.data)
  const seeds = chart([9, 0, 0, 0, 3])
  const cracks = propagateSurfaceDamage(seeds, chart([1, 1, 1, 1, 1]), { threshold: 1, iterations: 5 })
  assert.deepEqual([...cracks.data.slice(0, 5)], [9, 9, 3, 3, 3])
  assert.deepEqual(
    [
      ...propagateSurfaceDamage(seeds, chart([1, 1, 0, 1, 1]), {
        threshold: 1,
        iterations: 5,
      }).data.slice(0, 5),
    ],
    [9, 9, 0, 3, 3],
  )
})

const ray = { cosine: 0.8, azimuth: 0, wavelengthNm: 550, albedo: 0.3 }
const coat = { kind: 'coat', weight: 0.7, roughness: 0.2 } as const
const thin = { kind: 'thin', weight: 0.6, thicknessM: 0.001, absorption: 100, ior: 1.5 } as const
const grain = { kind: 'anisotropic', weight: 0.6, roughness: 0.22, axis: [1, 0] } as const
const sss = { kind: 'subsurface', weight: 0.3, thicknessM: 0.002, radiusM: 0.001 } as const
const film = { kind: 'film', weight: 0.55, ior: 1.6, substrateIor: 1.3, thicknessNm: 545 } as const
const cloth = { kind: 'cloth', weight: 0.3 } as const
const stack: OpticalLayer[] = [coat, grain, thin, sss, film, cloth]

test('Optical layers conserve energy, rotate the reflection lobe and retain spectral and spatial variation', () => {
  const response = (layers: OpticalLayer[]) => evaluateMaterialOptics(layers, ray)
  assert.deepEqual(
    response([
      { ...coat, weight: 0 },
      { ...film, thicknessNm: 0 },
    ]),
    response([]),
  )
  assert.ok(response([thin]).transmitted > response([{ ...thin, thicknessM: 0.01 }]).transmitted)
  assert.ok(response([sss]).scattered > 0)
  assert.ok(
    response([cloth]).reflected < evaluateMaterialOptics([cloth], { ...ray, cosine: 0.1 }).reflected,
  )
  assert.notEqual(
    response([film]).reflected,
    evaluateMaterialOptics([film], { ...ray, wavelengthNm: 450 }).reflected,
  )
  for (const [x, y] of [
    [1, 0],
    [0, 1],
  ]) {
    const samples = Array.from(
      { length: 180 },
      (_, degrees) =>
        evaluateMaterialOptics([{ ...grain, axis: [x, y] }], {
          ...ray,
          azimuth: (degrees * Math.PI) / 180,
        }).reflected,
    )
    assert.ok(Math.abs(samples.indexOf(Math.max(...samples)) - y * 90) <= 3)
  }
  const weights = scatteringWeights(0.001, [0, 0.001, 0.002])
  assert.ok(weights[0] > weights[1] && weights[1] > weights[2])
  assert.ok(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-12)
  for (let i = 0; i <= 100; i++) {
    const r = evaluateMaterialOptics(stack, { ...ray, albedo: 1, cosine: i / 100 })
    assert.ok(Math.abs(r.absorbed + r.transmitted + r.reflected + r.scattered - 1) < 1e-12)
  }
  assert.throws(() => checkOpticalEnergy({ reflected: 1, transmitted: 0.02, scattered: 0 }))
  assert.throws(() => response([{ ...grain, axis: [0, 0] }]))
})

test('Single responses use Matter, layered responses compile as an independent graphics pass on both backends', async () => {
  const base = surface.of({})
  assert.equal(opticalSurface(base, [{ ...coat, weight: 0 }]), base)
  for (const layer of [grain, coat, sss, { ...thin, ior: 1, absorption: 0 }]) {
    const shaded = opticalSurface(base, [layer])
    assert.match(print(shaded).body, /matter_shade/)
  }
  assert.throws(() => opticalSurface(base, stack))
  const document = documentOf(
    color('rays'),
    color('energy'),
    pass.image('input', {
      writes: [write('rays', { as: 'rays' })],
      program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(0.8, 0.0, 550.0, 0.3)); }',
    }),
    materialOpticalPass('layered', { input: 'rays', output: 'energy', layers: stack }),
    show('energy'),
  )
  for (const profile of [webgl, webgpu]) {
    const plan = compilePlan(document, profile)
    assert.ok(JSON.stringify(plan).includes('layered'))
    const kit = setup({ recording: { capabilities: profile, compute: profile === webgpu } })
    try {
      const view = await kit.view({ document })
      run(view)
      assert.equal(kit.work('layered').length, 1)
      view.dispose()
      assert.deepEqual(kit.device.live, [])
    } finally {
      kit.renderer.dispose()
      kit.device.dispose()
    }
  }
})
