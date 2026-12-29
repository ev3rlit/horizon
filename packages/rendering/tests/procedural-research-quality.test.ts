import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyMaterialCalibration,
  compareMaterial,
  fitMaterial,
  gradeMaterial,
  type MaterialControls,
  type MaterialSampleSet,
} from '../src/features/material/research'

function plate(side = 32) {
  const width = side,
    height = side,
    n = side ** 2
  const sample = (f: (i: number) => number) => Float64Array.from({ length: n }, (_, i) => f(i))
  const rgb = (x: Float64Array) => Float64Array.from({ length: 3 * n }, (_, i) => x[Math.floor(i / 3)])
  const roughness = sample((i) => (i % 16) / 16)
  const heightM = sample((i) => (0.006 * (i % 5)) / 4)
  const color = rgb(roughness)
  const normal = Float64Array.from({ length: 3 * n }, (_, i) => [0, 0.6, 0.8][i % 3])
  const metallic = sample(() => 0)
  const captures = {
    width,
    height,
    diffuse: color,
    directional: rgb(sample((i) => (i % 5) / 4)),
    hdri: rgb(sample((i) => (i % 3) / 2)),
  }
  return {
    width,
    height,
    extentM: [1.15, 1.15] as const,
    color,
    roughness,
    metallic,
    heightM,
    normal,
    resolutionM: 1e-6,
    captures,
  } satisfies MaterialSampleSet
}

test('EMSS v1 keeps per-component floors distinct from the unrounded aggregate', () => {
  assert.equal(gradeMaterial([94, 91, 96, 87, 88, 92, 90]).emss, 91.2)
  assert.equal(gradeMaterial([100, 100, 100, 100, 100, 100, 79]).status, 'fail')
  assert.equal(gradeMaterial(Array(7).fill(89.99999)).status, 'fail')
  assert.equal(gradeMaterial(Array(7).fill(90)).status, 'pass')
  assert.equal(gradeMaterial([100, 100, null]).emss, null)
  assert.equal(gradeMaterial([Infinity]).status, 'invalid')
})

test('a complete self comparison measures all seven terms, including constant fields', () => {
  const a = plate()
  const result = compareMaterial(a, a)
  assert.equal(result.emss, 100)
  assert.deepEqual(result.scores, Array(7).fill(100))
  assert.equal(result.status, 'pass')
  assert.equal(result.diagnostics.pitchXM, 1.15 / 32)
  a.heightM.fill(0)
  a.roughness.fill(0.8)
  a.color.fill(0.4)
  assert.equal(compareMaterial(a, a).emss, 100)
  const b = plate()
  const altered = compareMaterial(a, b)
  assert.ok(altered.scores.every((v, i) => v !== null && (i === 6 || v < 100)))
  assert.equal(altered.diagnostics.lumaEnergyTV, 1)
  assert.equal(altered.diagnostics.heightCorrelation, 1)
})

test('dropping unmeasured displacement cannot earn a score or hide other observations', () => {
  const a = plate()
  for (const ref of [
    { ...a, heightM: undefined },
    { ...a, resolutionM: undefined },
    { ...a, metallic: undefined },
  ]) {
    const report = compareMaterial(ref, a)
    assert.equal(report.emss, null)
    assert.equal(report.status, 'incomplete')
    assert.equal(report.diagnostics.roughnessQ, 0)
    assert.equal(report.diagnostics.normalQ, 0)
  }
  const noForeground = { ...a, captures: { ...a.captures, mask: new Uint8Array(a.width * a.height) } }
  assert.ok(compareMaterial(noForeground, noForeground).reasons.includes('patch.missing'))
  const l = compareMaterial(a, {
    ...a,
    captures: { ...a.captures, directional: new Float64Array(a.color.length).fill(1) },
  })
  assert.ok(l.scores[6]! < 80)
  const malformed = compareMaterial(a, { ...a, roughness: a.roughness.slice(1) })
  assert.equal(malformed.status, 'incomplete')
  a.normal[0] = NaN
  assert.equal(compareMaterial(a, a).status, 'invalid')
})

test('independent sign, scale, leakage, AO, geometry and boundary controls veto high scores', () => {
  const a = plate()
  const flipped = { ...a, normal: a.normal.map((x, i) => (i % 3 === 1 ? -x : x)) }
  for (const [code, checks] of Object.entries({
    'source.leak': { referenceReads: ['scan.jpg'] },
    'normal.axis': { slopes: [{ axis: 'v', normal: [0, -0.6, 0.8], expected: 1, lights: [0.3, 0.9] }] },
    'ao.contamination': { colorWithoutAO: a.color.map((x) => 0.7 * x) },
    'calibration.geometry': { beforeCalibration: flipped },
    'boundary.mismatch': { neighbours: [{ a: [1, 0.03], b: [1, 0.01], tolerance: 1e-5 }] },
  } satisfies Record<string, MaterialControls>)) {
    const report = compareMaterial(a, a, checks)
    assert.equal(report.status, 'invalid')
    assert.deepEqual(report.reasons, [code])
    assert.equal(report.emss, null)
  }
  assert.equal(compareMaterial(a, flipped).diagnostics.angleQ, 0)
  const metres = { ...a, heightM: a.heightM.map((x) => 1000 * x) }
  assert.equal(compareMaterial(a, metres, { heightRangeM: [0, 0.006] }).status, 'invalid')
  assert.equal(compareMaterial(a, { ...a, extentM: [2, 2] }).status, 'invalid')
})

test('common-band comparison integrates cells and renormalizes a denser normal map', () => {
  const a = plate(16)
  const b = plate(32)
  for (const key of ['color', 'normal', 'metallic', 'roughness', 'heightM'] as const) {
    const stride = a[key].length / 256
    b[key].forEach((_, i) => {
      const j = Math.floor(i / stride)
      b[key][i] = a[key][(Math.floor(j / 64) * 16 + Math.floor((j % 32) / 2)) * stride + (i % stride)]
    })
  }
  const report = compareMaterial(a, { ...b, captures: a.captures })
  assert.equal(report.diagnostics.width, 16)
  assert.equal(report.emss, 100)
  const holes = compareMaterial(a, { ...a, heightM: new Float64Array(256).fill(-0.01) })
  assert.equal(holes.diagnostics.diameter, 0.25)
})

test('a frozen monotone fit changes color and roughness only and invalidates stale captures', () => {
  const a = plate(),
    b = plate()
  b.roughness.fill(0.88)
  b.color.fill(0.2)
  const fit = fitMaterial(a, b)
  assert.equal(fit.luminance.length, 1)
  assert.equal(fit.roughness.length, 1)
  assert.equal(fit.roughness[0][1], 0.46875)
  assert.ok(fit.warnings.includes('saturation.zero'))
  const result = applyMaterialCalibration(b, JSON.parse(JSON.stringify(fit)))
  assert.equal(result.heightM, b.heightM)
  assert.equal(result.normal, b.normal)
  assert.equal(result.captures, undefined)
  assert.equal(result.roughness[0], 0.46875)
  assert.equal(b.roughness[0], 0.88)
  assert.equal(compareMaterial(a, result, { beforeCalibration: b }).status, 'incomplete')
  const varied = fitMaterial(a, plate())
  assert.equal(varied.roughness.length, 17)
  assert.throws(() =>
    applyMaterialCalibration(b, {
      ...fit,
      luminance: [
        [1, 0],
        [0, 1],
      ],
    }),
  )
})
