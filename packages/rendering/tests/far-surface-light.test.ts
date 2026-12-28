import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  airSample,
  volume,
  heightFog,
  aerial,
  shadowCut,
  shadowPage,
  shadowVisibility,
  traceDistance,
  distantLighting,
} from '../src/far/surface'

test('one physical atmosphere and fog, direction-dependent haze and exact optical depth', () => {
  const air = {
    rayleigh: [1e-5, 2e-5, 3e-5],
    rayleighHeight: 8000,
    mie: [4e-5, 4e-5, 4e-5],
    mieAbsorption: [1e-5, 1e-5, 1e-5],
    mieHeight: 1200,
    mieForward: 0.8,
  } as const
  assert.ok(airSample(air, 0, 1, [1, 1, 1]).source[0] > airSample(air, 0, -1, [1, 1, 1]).source[0])
  assert.ok(
    airSample(air, 1000, 1, [1, 1, 1]).extinction[0] < airSample(air, 0, 1, [1, 1, 1]).extinction[0],
  )
  const fog = {
    key: 'drops',
    at: () => heightFog(0, { extinction: 0.01, depth: 1, falloff: 3 }, [1, 1, 1]),
  }
  const t = volume(100, 16, [fog])
  assert.ok(Math.abs(t.transmission[0] - Math.exp(-1)) < 1e-12)
  assert.ok(Math.abs(aerial([1, 1, 1], t)[0] - 1) < 1e-12)
  assert.throws(() => volume(100, 16, [fog, fog]))
  assert.deepEqual(
    distantLighting({}, {}).map((f) => f.id),
    ['atmosphere', 'fog.ground', 'volume.march', 'shadow.cascaded', 'sky.composite'],
  )
})

test('off-screen hierarchy, bounded blend and page reuse require the same light', () => {
  const receiver = { min: [0, 0, 0], max: [1, 1, 1] } as const
  const a = { id: 'bridge', min: [100, 10, 0], max: [101, 11, 1], error: 0.5 } as const
  const b = { id: 'bank', min: [100, 30, 0], max: [101, 31, 1], error: 0.1 } as const
  assert.deepEqual(shadowCut(receiver, [10, 1, 0], 200, [a, b], 0.3), {
    casters: ['bridge'],
    refine: ['bridge'],
  })
  assert.deepEqual(
    [3500, 3750, 4000, 32000].map((d) => shadowVisibility(d, 0.75, 0.25)),
    [0.75, 0.5, 0.25, 0.25],
  )
  const key = { light: 'before', tile: 'x', revision: 4 }
  const { page } = shadowPage(key, 3, undefined, () => new Float32Array(16))
  assert.equal(shadowPage(key, 5, page, () => assert.fail()).age, 2)
  assert.equal(shadowPage({ ...key, light: 'after' }, 5, page, () => new Float32Array(16)).redrawn, true)
})

test('distance comparison falls back on uncertain rays and scales conservative steps', () => {
  const p = [0, 0, 0] as const,
    sun = [1, 0, 0] as const
  assert.equal(
    traceDistance(p, sun, 1, () => undefined),
    'fallback',
  )
  assert.equal(
    traceDistance(p, sun, 1, () => 0),
    'fallback',
  )
  assert.equal(
    traceDistance(p, sun, 1, () => 2),
    'clear',
  )
  assert.equal(
    traceDistance(p, sun, 1, ([x]) => (x >= 0.5 ? -0.2 : 2), [0.25, 1, 1]),
    'blocked',
  )
})
