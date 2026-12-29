import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitResponse, localEnergy, refine, refineControls, preimage, study } from './calibrate.mjs'

test('dyadic power keeps the common level and edges of each sample window separate', () => {
  const plane = Float64Array.from({ length: 32 }, (_, i) => {
    const x = i % 4,
      y = (i >> 2) % 4
    return 400 * (i >> 4) + (x < 2 ? 3 : -3) + ((x + y) % 2 ? 2 : -2)
  })
  assert.deepEqual(localEnergy(plane, 4, 8), [4, 9])
  assert.deepEqual(localEnergy(Float64Array.of(1, 1, 1, 1, 22, 22, 22, 22), 2, 4), [0])
  assert.throws(() => localEnergy(new Float64Array(16), 3, 2))
  assert.throws(() => localEnergy(new Float64Array(15), 4, 2))
})

test('the bounded fit keeps fixed values, ties and the original vector intact', () => {
  const seed = Object.freeze([0, 0.4, 1.5])
  const loss = ([a, b, c]) => ({ loss: (a - 1.2) ** 2 + (b - 0.26) ** 2 + (c - 1.0) ** 2 })
  const bounds = [
    [0, 1],
    [0, 1],
    [1.5, 1.5],
  ]
  const fitted = refine(seed, bounds, loss)
  assert.equal(fitted.coefficients[0], 1)
  assert.ok(Math.abs(fitted.coefficients[1] - 0.26) < 0.02)
  assert.equal(fitted.coefficients[2], 1.5)
  assert.deepEqual(refine(seed, bounds, loss), fitted)
  assert.deepEqual(refine(seed, bounds, () => ({ loss: 1 })).coefficients, seed)
  assert.throws(() => refine(seed, bounds, ([x]) => ({ loss: x ? NaN : 0 })))
})

test('the four closures keep step depth separate from a tint on the same region', () => {
  const graph = {
    region: { source: 'channel', pigment: { share: 0.6 }, depthM: -0.003 },
    lumaDetail: 0.7,
    normalDepthM: 0.002,
  }
  const light = { region: { ...graph.region, pigment: { share: 0.82 } }, lumaDetail: 0.4 }
  const shape = { depthM: -0.002, normalDepthM: 0.004 }
  const r = refineControls(graph, { light, shape })
  assert.equal(r.neutral, graph)
  assert.deepEqual(r.pigment, { ...graph, ...light })
  assert.deepEqual(r.contour, {
    ...graph,
    normalDepthM: 0.004,
    region: { ...graph.region, depthM: -0.002 },
  })
  assert.deepEqual(r.paired, {
    ...r.pigment,
    normalDepthM: 0.004,
    region: { ...light.region, depthM: -0.002 },
  })
  assert.equal(graph.region.depthM, -0.003)
})

test('an unavailable physical channel leaves all geometry untouched', () => {
  const params = {
    pigment: [
      [0, 0, 0],
      [0.5, 0.5, 0.5],
      [1, 1, 1],
    ],
    lumaDetail: 0.5,
    reliefGain: 0.82,
    normalDepthM: 0.03,
    datumM: 0,
  }
  const ref = {
    light: [0.1, 0.2, 0.3, 0.4, 0.5],
    angle: [3, 6, 7],
    heightM: [0, 0.01, 0.014, 0.02],
    bands: { luma: [0.01, 0.002], normal: [0.1, 0.01] },
  }
  const samples = new Float32Array((4 ** 2 + 2 ** 2) * 17)
  for (let i = 0; i < 20; i++) {
    samples[i * 17] = 0.3
    samples[i * 17 + 1] = 0.2
    samples[i * 17 + 2] = i % 2 ? -0.25 : 0.25
  }
  for (const partial of [
    { bands: { luma: ref.bands.luma } },
    { heightM: [0, 0, null, 0] },
    { angle: null },
  ]) {
    const stats = fitResponse(
      { positions: [[0, 0]], large: 4, small: 2, lanes: 17, target: [ref, { ...ref, ...partial }] },
      samples,
      params,
    )
    assert.deepEqual(stats.shape, {})
    const variants = refineControls(params, stats)
    assert.deepEqual(variants.paired, variants.pigment)
    assert.deepEqual(variants.neutral, variants.contour)
    assert.deepEqual(variants.neutral, params)
  }
})

test('a fitted transfer curve keeps stable plateaus and can be faded to the uncorrected substrate', () => {
  const curve = [
    [0, 0],
    [0.2, 0.4],
    [0.3, 0.4],
    [0.5, 0.8],
    [1, 1],
  ]
  assert.equal(preimage(curve, 0), 0)
  assert.equal(preimage(curve, 1), 1)
  assert.equal(preimage(curve, 0.4), 0.2)
  assert.ok(Math.abs(preimage(curve, 0.6) - 0.4) < 1e-12)
  const params = {
    toneCurve: curve,
    pigment: [
      [0, 0, 0],
      [0.5, 0.5, 0.5],
      [1, 1, 1],
    ],
  }
  const info = {
    positions: [[0, 0]],
    large: 2,
    small: 2,
    lanes: 17,
    target: [{ light: [0, 0.1, 0.2, 0.3, 0.4], bands: { luma: [0.01] } }],
  }
  const data = Float64Array.from({ length: 4 * 17 }, (_, i) => (i % 17 === 0 ? 0.6 : 0))
  const { pigment } = study(info, data, 0, params)
  assert.equal(pigment([0, 1, 1, 1, 1]).light[2], 0.6)
  assert.ok(Math.abs(pigment([0, 1, 1, 0, 1]).light[2] - 0.4) < 1e-12)
})

test('the bright slope remains adjustable when the dark ramp has reached black', () => {
  const signal = new Float32Array(4 * 17)
  for (let i = 0; i < 4; i++) {
    signal[i * 17] = 0.5
    signal[i * 17 + 2] = i < 2 ? -0.125 : 0.125
  }
  const info = {
    positions: [[0, 0]],
    large: 2,
    small: 2,
    lanes: 17,
    target: [{ light: [0, 0.1, 0.2, 0.3, 0.4], bands: { luma: [0.01] } }],
  }
  const { pigment } = study(info, signal, 0)
  const plain = pigment([1, 1, 1, 1, 1])
  const bright = pigment([1, 1, 1, 1, 2])
  assert.equal(plain.light[0], bright.light[0])
  assert.equal(plain.light[4], 0.625)
  assert.equal(bright.light[4], 0.75)
})
