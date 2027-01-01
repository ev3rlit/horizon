import test from 'node:test'
import assert from 'node:assert/strict'
import { math } from 'everlight-engine/observation/analysis'
import * as features from '@everlight/rendering/features'
import * as material from '@everlight/rendering/material'
import { results } from '../coverage.js'

function close(x: number | null, y: number, tolerance = 1e-10) {
  assert.ok(x !== null && Math.abs(x - y) <= tolerance, String(x) + ' vs ' + y)
}
function plane(width: number, v: (x: number, y: number) => number): math.Grid {
  return {
    width,
    height: width,
    values: Float64Array.from({ length: width ** 2 }, (_, i) => v(i % width, Math.floor(i / width))),
    spacing: [1 / width, 1 / width],
  }
}
const tone = (f: number, n = 64, shift = 0) =>
  plane(n, (x) => 0.5 + 0.25 * Math.cos((2 * Math.PI * f * (x + shift)) / n))

test('A03 / weighted histogram and moments / compare disjoint and reversed tiles', (t) => {
  const g = { width: 2, height: 1, values: [0, 2], weight: [1, 3] }
  const s = math.moments(g)
  assert.equal(s.mean, 1.5)
  assert.equal(s.variance, 0.75)
  const keep = math.moments({ ...g, mask: [0, 1] })
  results(t)(
    'Validity Mask|Sampling Weight|Statistical|Statistical Analysis|기존 수학 함수 검토',
    'sample count, mass, m and m²',
    [s.count, s.mass, s.mean, s.variance, keep.count, keep.mass, keep.mean, keep.variance],
    [2, 4, 1.5, 0.75, 1, 3, 2, 0],
  )
  assert.equal(s.standardDeviation, Math.sqrt(0.75))
  const h = math.histogram(g, [0, 1, 2])
  assert.deepEqual(h.mass, [1, 3])
  const a = math.select(g, [
      [0, 0],
      [1, 1],
    ]),
    b = math.select(g, [
      [1, 0],
      [2, 1],
    ])
  for (const [u, v] of [
    [a, b],
    [b, a],
  ]) {
    assert.deepEqual(math.mergeHistogram(math.histogram(u, h.edges), math.histogram(v, h.edges)), h)
    const both = math.mergePairs(math.moments(u), math.moments(v))
    close(both.covariance, 0.75)
    close(both.meanX, 1.5)
  }
  assert.equal(math.percentile({ ...g, weight: [1, 1] }, 0.5), 1)
  assert.throws(() => math.percentile(g, 0.5), /mass/)
  assert.throws(() => math.moments({ ...g, weight: [-1, 0] }), /weight/)
  assert.equal(math.moments({ ...g, mask: [0, 0] }).mean, null)
  assert.equal(math.mergePairs(math.moments({ ...g, mask: [0, 0] }), math.moments(a)).covariance, 0)
  assert.equal(math.quantile([0, 2], 0.5, 'rank'), 0)
  assert.equal(math.quantile([0, 2], 0.5, 'nearest'), 2)
  const four = { width: 4, height: 1, values: [-1, 0, 1, 3] }
  assert.deepEqual(math.histogram(four, [0, 1, 2]), {
    edges: [0, 1, 2],
    mass: [1, 1],
    below: 1,
    above: 1,
  })
  close(math.moments({ width: 2, height: 1, values: [0, 2] }).kurtosis, 1)
  close(math.moments({ width: 2, height: 1, values: [0, 2] }).skewness, 0)
  assert.equal(math.entropy([1, 1]), 1)
  assert.deepEqual(math.distributionDistance([1, 0], [0, 1], [0, 2]), {
    tv: 1,
    intersection: 0,
    jensenShannon: 1,
    wasserstein: 2,
    delta: [-1, 1],
  })
  assert.deepEqual(math.vectorDistance([0], [1]), { euclidean: 1, cosine: null })
})

test('A04 / impulse and sine / independent complex sum, phase and inverse', () => {
  for (const g of [
    plane(8, (x, y) => Number(x === 2 && y === 5)),
    plane(8, (x) => Math.sin((Math.PI * x) / 2)),
    plane(8, () => 7),
  ]) {
    const s = math.spectrum(g)
    const mean = Array.from(g.values).reduce((x, y) => x + y, 0) / 64
    for (let k = 0; k < 64; k++) {
      let re = 0,
        im = 0
      for (let i = 0; i < 64; i++) {
        const phase = (-2 * Math.PI * ((i % 8) * (k % 8) + (i >> 3) * (k >> 3))) / 8
        re += (g.values[i] - mean) * Math.cos(phase)
        im += (g.values[i] - mean) * Math.sin(phase)
      }
      close(s.coefficients[k * 2], re)
      close(s.coefficients[k * 2 + 1], im)
      close(s.power[k], (re * re + im * im) / 64 ** 2)
    }
    math.createFourier(8).inverse(s.coefficients)
    for (let i = 0; i < 64; i++) close(s.coefficients[i * 2] / 64, g.values[i] - mean)
    close(
      s.bands.reduce((a, b) => a + b, 0),
      math.moments(g).variance!,
    )
  }
  assert.throws(() => math.spectrum({ ...tone(1, 4), mask: new Uint8Array(16) }), /incomplete/)
})

test('A04 / 64² and 128² / blur, noise, color, rotation, translation, alias and tied maxima', (t) => {
  const g = tone(8),
    ref = math.spectrum(g)
  const edges = Array.from({ length: 9 }, (_, i) => i / 8)
  const rounded = Float32Array.from(g.values),
    rgb = { ...g, values: rounded }
  const shifted = { ...rgb, values: rounded.map((v) => v + 0.125) }
  close(
    math.distributionDistance(math.histogram(rgb, edges).mass, math.histogram(shifted, edges).mass)!.tv,
    0.625,
  )
  const raster = features.createRaster(
    { columns: 64, rows: 64, spacing: 1 / 64, origin: [0, 0] },
    rounded,
  )
  const blurred = material.processRaster(raster, [{ kind: 'blur', radius: 2, sigma: 1 }], {
    edge: 'repeat',
  })
  close(ref.variance, 0.03125)
  close(math.spectrum({ ...g, values: blurred.data }).variance, 0.017483, 1e-6)
  let seed = 7
  const noisy = {
    ...g,
    values: rounded.map((v) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return v + (seed >>> 31 ? 1 : -1) / 16
    }),
  }
  assert.ok(
    math
      .spectrum(noisy)
      .radial.slice(4)
      .reduce((x, y) => x + y, 0) > 0.002,
  )
  close(math.spectrum(plane(64, (_, y) => g.values[y])).dominant, Math.PI / 2)
  assert.equal(ref.peaks.length, 2)
  const m = math.mode(math.spectrum(tone(8, 64, 2)), [8, 0])
  assert.equal(m.status, 'measured')
  close(m.phase, Math.PI / 2)
  close(m.power, ref.power[8])
  const alias = math.spectrum(tone(56))
  close(math.spectralDistance(ref, alias).relative, 0)
  assert.throws(() => math.spectralDistance(ref, math.spectrum(tone(8, 128))), /support/)
  close(alias.power[8], ref.power[8])
  assert.deepEqual(math.mode(alias, [56, 0]), { status: 'need', reason: 'resolution' })
  const fine = math.mode(math.spectrum(tone(56, 128)), [56, 0])
  assert.equal(fine.status, 'measured')
  results(t)(
    'Spectral|Frequency Analysis',
    'm² and cycle/m',
    [ref.variance, ref.power[8], fine.power, ref.nyquist[0]],
    [1 / 32, 1 / 64, 1 / 64, 32],
  )
  close(fine.power, 0.25 ** 2 / 4)
  const x = tone(4),
    y = tone(5)
  const bands = math.spectrum(x).bands
  assert.equal(bands.length, 24)
  close(math.vectorDistance(bands, math.spectrum(y).bands).euclidean, 0)
  const r = (a: math.Grid) => math.pairs(a, a, [8 / 64, 0]).correlation!
  close(Math.abs(r(x) - r(y)), 0.302836, 1e-6)
})

test('A05 / two fields / physical displacement, ownership, mask, joint and gradients', (t) => {
  const check = results(t),
    ramp = plane(4, (x) => x / 4)
  const interior = math.gradient(ramp, 'valid'),
    clamp = math.gradient(ramp, 'clamp'),
    wrap = math.gradient(ramp, 'repeat')
  check(
    'Boundary Mode',
    'validity, m/m',
    [interior.x.mask[4], clamp.x.values[4], wrap.x.values[4], interior.x.values[5]],
    [0, 0.5, -1, 1],
  )
  const shifted = plane(4, (x) => ((x + 1) % 4) / 4)
  const delta: number[] = []
  math.visitPairs(
    ramp,
    shifted,
    [0, 0],
    'valid',
    [
      [0, 0],
      [4, 1],
    ],
    (x, y) => delta.push(y - x),
  )
  check('Pointwise', 'm per matched sample', delta, [0.25, 0.25, 0.25, -0.75])
  const a = { width: 2, height: 1, values: [0, 1] },
    b = { ...a, values: [1, 0] }
  assert.equal(math.moments(a).mean, math.moments(b).mean)
  assert.equal(math.pairs(a, a).covariance, 0.25)
  assert.equal(math.pairs(a, b).covariance, -0.25)
  close(math.pairs(a, b).correlation, -1)
  assert.equal(math.pairs(a, b).variogram, 0.5)
  assert.deepEqual(math.joint(a, b, [0, 0], 'valid', [0, 0.5, 1], [0, 0.5, 1]).mass, [0, 1, 1, 0])
  assert.equal(math.pairs(a, b, [1, 0]).correlation, null)
  assert.equal(math.pairs(a, { ...b, values: [0, 0] }).correlation, null)
  assert.deepEqual(math.pearson([0, 0], [0, 0], 2), { constant: 3, coefficient: 0 })
  const g = plane(64, (x) => x / 64),
    d: math.Point2 = [1 / 64, 0]
  const cut = (start: number, end: number) =>
    math.pairs(g, g, d, 'valid', [
      [start, 0],
      [end, 64],
    ])
  assert.deepEqual([cut(0, 26).count, cut(26, 27).count, cut(27, 64).count], [1664, 64, 2304])
  assert.equal(math.pairs(g, g, d).count, 4032)
  assert.equal(math.pairs(g, g, d, 'repeat').count, 4096)
  const mask = new Uint8Array(4096).fill(1)
  mask[26] = 0
  const masked = { ...g, mask }
  assert.equal(math.pairs(masked, masked, d).count, 4030)
  assert.throws(() => math.pairs(g, g, [0.001, 0]), /interpolation/)
  const valid = math.gradient(g)
  assert.equal(valid.x.mask[0], 0)
  close(valid.x.values[1], 1)
  close(math.gradient(g, 'clamp').x.values[0], 0.5)
  close(math.gradient(plane(16, (x, y) => (x * x + y * y) / 256)).laplacian.values[34], 4)
})
test('A06 / binary grid / stable integer labels, comparison direction and periodic seam', () => {
  const g = { width: 3, height: 2, values: [1, 0, 1, 0, 0, 0] }
  const labels = math.components(g, 1)
  assert.deepEqual([...labels.labels], [0, -1, 2, -1, -1, -1])
  assert.deepEqual(math.components(g, 1, { repeat: true }).sizes, [2])
  assert.deepEqual(math.components(g, 0, { below: true }).sizes, [4])
  assert.equal(math.components({ ...g, mask: [1, 0, 0, 1, 1, 1] }, 1).count, 1)
})
test('A03 / known joint population / weighted conditional and local statistics', () => {
  const g: math.Grid = {
    width: 3,
    height: 2,
    values: [0, 10, 20, 30, 40, 50],
    weight: [0, 1, 1, 1, 1, 2],
  }
  const mask = { ...g, values: [1, 0, 1, 0, 1, 0] }
  const selected = math.select(
    g,
    [
      [0, 0],
      [3, 2],
    ],
    mask,
  )
  assert.deepEqual(math.histogram(selected, [0, 25, 40]).mass, [1, 1])
  assert.equal(
    math.moments(g, [
      [1, 0],
      [3, 1],
    ]).variance,
    25,
  )
  const point = math.moments(g, [
    [2, 1],
    [3, 2],
  ])
  assert.equal(point.skewness, null)
  assert.equal(point.kurtosis, null)
  assert.equal(math.moments({ ...g, weight: [0, 0, 0, 0, 0, 0] }).variance, null)
  assert.equal(math.percentile({ ...g, mask: new Uint8Array(6) }, 0.2), null)
  assert.throws(() => math.histogram(g, [0, 10, 10]), /edges/)
  assert.throws(
    () => math.mergeHistogram(math.histogram(g, [0, 40]), math.histogram(g, [0, 50])),
    /support/,
  )
  assert.equal(math.entropy([0, 0]), null)
  assert.throws(() => math.distributionDistance([1, 0], [0, 1], [2, 0]), /edges/)
  assert.throws(() => math.vectorDistance([1, 2], [1]), /length/)
})
test('A04 / single-axis waves / raw energy, unresolved directions and leakage diagnostics', () => {
  const horizontal = math.spectrum(tone(8)),
    constant = math.spectrum(plane(64, () => 2))
  close(horizontal.directional[0], 1 / 32)
  close(horizontal.radial[3], 1 / 32)
  close(horizontal.entropy, 1)
  close(horizontal.anisotropy, 1)
  close(math.logSlope([1, 2, 4], [1, 0.25, 0.0625]), -2)
  assert.equal(constant.entropy, null)
  assert.equal(constant.dominant, null)
  assert.equal(constant.anisotropy, null)
  assert.equal(constant.slope, null)
  assert.deepEqual(constant.peaks, [])
  assert.equal(math.spectralDistance(constant, horizontal).relative, null)
  const offGrid = math.spectrum(tone(8.5))
  assert.ok(offGrid.radial.filter((x) => x > 1e-6).length > 1)
  assert.deepEqual(math.mode(offGrid, [8.5, 0]), { status: 'need', reason: 'extent' })
})
test('A05 / stepped samples / origin weight, negative lag and censored correlation length', () => {
  const g: math.Grid = {
    width: 4,
    height: 1,
    values: [0, 1, 0, 1],
    weight: [1, 2, 4, 8],
    spacing: [0.5, 1],
  }
  const lag = math.pairs(g, g, [-0.5, 0])
  assert.equal(lag.mass, 14)
  close(lag.correlation, -1)
  close(
    math.correlationLength(g, [
      [0, 0],
      [0.5, 0],
    ]).value,
    0.25 * (1 - Math.exp(-1)),
  )
  assert.deepEqual(
    math.correlationLength(g, [
      [0, 0],
      [1, 0],
    ]),
    { value: null, lowerBound: 1 },
  )
  assert.deepEqual(math.correlationLength({ ...g, values: [1, 1, 1, 1] }, [[0.5, 0]]), {
    value: null,
    lowerBound: null,
  })
  assert.throws(
    () =>
      math.correlationLength(g, [
        [0.5, 0],
        [0, 1],
      ]),
    /axis/,
  )
  assert.equal(math.pairs(g, g, [2, 0]).correlation, null)
  assert.equal(math.pairs(g, g, [2, 0]).variogram, null)
  assert.throws(() => math.pairs(g, { ...g, spacing: [0.6, 1] }), /alignment/)
  assert.deepEqual(math.joint(g, g, [0.5, 0], 'repeat', [0, 0.5, 1], [0, 0.5, 1]).mass, [0, 10, 5, 0])
  const slope = math.gradient(plane(8, (x, y) => (3 * x + 4 * y) / 8)).magnitude
  assert.deepEqual(math.histogram(slope, [0, 2, 5]).mass, [0, 36])
})
