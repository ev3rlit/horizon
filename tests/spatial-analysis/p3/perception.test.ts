import { test } from 'node:test'
import { results } from '../coverage.js'
import assert from 'node:assert/strict'
import {
  materialPerception,
  materialLocalFeatures,
  reviewMaterialAppearance,
} from '@everlight/rendering/material'
import { neutralShift, checker, mockVotes } from '../appearance.js'
import { displacementFixture } from '../displacement.js'

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-9, String(a) + ' vs ' + b)

test('A25 / PH04 height datum / EMSS improves with identical lighting buffers', (t) => {
  const render = neutralShift()
  let total = 0
  for (const shape of ['plane', 'sphere'] as const) {
    const { before, after, visited, changed, base, shift } = render(shape)
    total += visited
    assert.equal(changed, 0)
    assert.deepEqual(base, shift)
    const local = materialLocalFeatures(base, shift)
    assert.equal(local.state, 'ok')
    close(local.ssim.value, 1)
    close(local.patches.featureDistance, 0)
    assert.ok(after.emss !== null && before.emss !== null)
    results(t)(
      'Material Perceptual Similarity',
      'shape, changed pixels, EMSS rises, local SSIM, feature distance',
      [shape, changed, after.emss > before.emss, local.ssim.value, local.patches.featureDistance],
      [shape, 0, true, 1, 0],
    )
    assert.deepEqual(local.patches.patchDistance, [0, 0])
    for (const light of ['diffuse', 'directional', 'hdri'] as const) {
      const features = materialPerception({ ...base, light }, { ...shift, light })
      assert.equal(features.state, 'ok')
      close(features.multiScaleSimilarity, 1)
      for (const scale of features.scales) {
        close(scale.featureDistance, 0)
        assert.deepEqual(scale.patchDistance, [0, 0, 0])
      }
    }
    console.log(
      JSON.stringify({
        test: 'A25',
        shape,
        visited,
        changed,
        emss: [before.emss, after.emss],
        heightQ: [before.diagnostics.heightQ, after.diagnostics.heightQ],
        displacement: false,
      }),
    )
  }
  assert.equal(total, 84840)
  const incomplete = reviewMaterialAppearance(
    { source: 'mock', displacement: false, silhouette: false, occlusion: false, grazing: true },
    mockVotes,
  )
  assert.equal(incomplete.status, 'incomplete')
  assert.deepEqual(incomplete.missing, ['displacement', 'silhouette', 'occlusion'])
})

test('A25 / same patch statistics / exchange the two halves of one 32-pixel step', (t) => {
  const a = checker(),
    b = checker(true)
  const d = materialPerception(a, b)
  assert.equal(d.state, 'ok')
  const [fine, coarse] = d.scales
  assert.equal(fine.count, 4)
  assert.equal(coarse.count, 1)
  // Four constant patches (two white). Coarse horizontal jump length is 32 out of 2*32*31 edges.
  close(fine.gram.reference[0][0], 0.5)
  close(fine.gram.reference[1][1], 0)
  close(coarse.gram.reference[0][0], 0.25)
  close(coarse.gram.reference[1][1], 0.25)
  close(coarse.gram.reference[0][2], 0.5 / 62)
  close(fine.ssim, 0.0001 / 1.0001)
  close(coarse.ssim, (-0.5 + 0.0009) / (0.5 + 0.0009))
  assert.ok(d.multiScaleSimilarity < 0)
  assert.equal(d.saliency.state, 'need')
  assert.equal(d.perceptualDistance.state, 'need')
  results(t)(
    'Saliency|perceptualDistance',
    'required model',
    [d.saliency.reason, d.perceptualDistance.reason],
    ['attentionModel', 'perceptualModel'],
  )
  const fineScore = 0.0001 / 1.0001,
    coarseScore = (-0.5 + 0.0009) / (0.5 + 0.0009)
  results(t)(
    'Perceptual|Perceptual Features|multiScaleSimilarity|structuralSimilarity',
    'SSIM at 16 and 32 px, mean, feature distances, attention and perceptual evidence',
    [
      fine.ssim,
      coarse.ssim,
      d.multiScaleSimilarity,
      fine.featureDistance,
      coarse.featureDistance,
      d.saliency.state,
      d.perceptualDistance.state,
    ],
    [fineScore, coarseScore, (fineScore + coarseScore) / 2, 0, 0, 'need', 'need'],
  )
  for (const f of d.scales) {
    close(f.featureDistance, 0)
    assert.deepEqual(f.patchDistance, [0, 0, 0])
  }
  const low = { ...a, diffuse: new Float32Array(a.diffuse.length) }
  const different = materialPerception(a, low)
  assert.equal(different.state, 'ok')
  close(different.scales[0].featureDistance, 0.5)
  close(different.scales[1].patchDistance[0], 0.5)
  assert.deepEqual(materialPerception({ ...a, light: 'directional' }, b), {
    state: 'need',
    reason: 'registration',
  })
  const mask = new Uint8Array(1024).fill(1)
  mask[0] = 0
  assert.deepEqual(materialPerception({ ...a, mask }, { ...b, mask }), {
    state: 'need',
    reason: 'support',
    size: 32,
  })
  assert.deepEqual(materialPerception({ ...a, mask }, b), { state: 'need', reason: 'registration' })
  assert.throws(() => materialPerception({ ...a, diffuse: [NaN] }, b), /capture/)
})

function capture(width: number, height: number, at: (x: number, y: number) => number) {
  const data = Float64Array.from({ length: width * height * 3 }, (_, i) =>
    at(Math.floor(i / 3) % width, Math.floor(i / (3 * width))),
  )
  return { width, height, diffuse: data, directional: data, hdri: data }
}

test('A25 / fixed spatial SSIM / one pixel stride, Gaussian moments and common complete windows', () => {
  const w = 13,
    h = 12
  const f = (x: number, y: number) => ((3 * x + y) % 8) / 8
  const g = (x: number, y: number) => (x === 6 && y === 5 ? 1 : f(x, y))
  const a = capture(w, h, f),
    b = capture(w, h, g)
  const left = new Uint8Array(w * h).fill(1),
    right = left.slice()
  left[0] = 0
  right[right.length - 1] = 0
  const measured = materialLocalFeatures({ ...a, mask: left }, { ...b, mask: right })
  assert.equal(measured.state, 'need')
  assert.equal(measured.reason, 'support') // The only complete aligned 8×8 patch contains (0,0).
  assert.equal(measured.patches, null)
  // Two-pass population moments, independent of the linked pair implementation.
  const expected: number[] = []
  for (let y = 5; y <= 6; y++)
    for (let x = 5; x <= 7; x++) {
      if ((x === 5 && y === 5) || (x === 7 && y === 6)) continue
      const entries: { weight: number; a: number; b: number }[] = []
      for (let j = -5; j <= 5; j++)
        for (let i = -5; i <= 5; i++) {
          const weight = Math.exp(-0.5 * (i / 1.5) ** 2) * Math.exp(-0.5 * (j / 1.5) ** 2)
          entries.push({ weight, a: f(x + i, y + j), b: g(x + i, y + j) })
        }
      const total = entries.reduce((s, e) => s + e.weight, 0)
      const mean = (fn: (x: number, y: number) => number) =>
        entries.reduce((s, e) => s + fn(e.a, e.b) * e.weight, 0) / total
      const m = mean((x) => x),
        n = mean((_, y) => y)
      const vx = mean((x) => (x - m) ** 2),
        vy = mean((_, y) => (y - n) ** 2),
        cov = mean((x, y) => (x - m) * (y - n))
      expected.push(
        ((2 * m * n + 0.0001) * (2 * cov + 0.0009)) / ((m * m + n * n + 0.0001) * (vx + vy + 0.0009)),
      )
    }
  assert.equal(measured.ssim.count, 4)
  close(measured.ssim.value!, expected.reduce((a, b) => a + b) / 4)
  const flat = materialLocalFeatures(
    capture(11, 11, () => 0),
    capture(11, 11, () => 1),
  )
  assert.equal(flat.state, 'ok')
  assert.equal(flat.ssim.count, 1)
  close(flat.ssim.value, 0.0001 / 1.0001)
  const small = capture(8, 8, () => 0.5)
  const short = materialLocalFeatures(small, small)
  assert.equal(short.state, 'need')
  assert.equal(short.reason, 'support')
  assert.equal(short.ssim.value, null)
  assert.equal(short.patches?.count, 1)
  assert.deepEqual(materialLocalFeatures(a, small), { state: 'need', reason: 'registration' })
  assert.throws(
    () =>
      materialLocalFeatures(
        capture(w, h, () => 1.01),
        a,
      ),
    /linear/,
  )
})

test('A25 / fixed 8×8 patches / raw paired means, interior derivatives and Gram entries', (t) => {
  const a = capture(17, 16, (x, y) => Number(y < 8 && x >= 4))
  const b = capture(17, 16, () => 0)
  const result = materialLocalFeatures(a, b)
  assert.equal(result.state, 'ok')
  assert.equal(result.ssim.count, 7 * 6)
  const f = result.patches
  assert.equal(f.count, 4)
  assert.deepEqual(f.columns, ['luminance', 'gradient'])
  const expected = [
    [0.5, 1 / 14],
    [1, 0],
    [0, 0],
    [0, 0],
  ]
  for (const [i, row] of expected.entries()) for (let j = 0; j < 2; j++) close(f.reference[i][j], row[j])
  assert.deepEqual(f.candidate, [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
  ])
  const gram = [
    [1.25 / 4, 1 / 112],
    [1 / 112, 1 / 784],
  ]
  for (const [i, row] of gram.entries())
    for (let j = 0; j < 2; j++) close(f.gram.reference[i][j], row[j])
  close(f.featureDistance, Math.hypot(...gram.flat()))
  results(t)(
    'patchDistribution|gramMatrix|featureDistance',
    'patch means, gradients, Gram entries, Frobenius distance',
    [...f.reference.flat(), ...f.gram.reference.flat(), f.featureDistance],
    [...expected.flat(), ...gram.flat(), Math.hypot(...gram.flat())],
  )
  assert.ok(f.patchDistance.every((x) => x > 0))
  const swapped = materialLocalFeatures(checker(), checker(true))
  assert.equal(swapped.state, 'ok')
  assert.deepEqual(swapped.patches.patchDistance, [0, 0])
  close(swapped.patches.featureDistance, 0)
  assert.ok(swapped.ssim.value < 1)
  console.log(JSON.stringify({ test: 'A25', ssim: result.ssim, patches: f }))
})

test('A25 / displaced plane and sphere / measure silhouette and grazing visibility independently', () => {
  const proof = displacementFixture()
  assert.deepEqual(proof.ridgePixels, [0, 128])
  assert.deepEqual(proof.grazingOcclusion, [false, true])
  console.log(JSON.stringify({ test: 'A25', ...proof }))
})

test('A25 / independent panel arithmetic / duplicates, author, absent motion and 23 voters', (t) => {
  const evidence = {
    source: 'mock',
    displacement: true,
    silhouette: true,
    occlusion: true,
    grazing: true,
  } as const
  const sample = reviewMaterialAppearance(evidence, mockVotes)
  assert.equal(sample.panel.n, 24)
  assert.equal(sample.panel.mean, 0.5)
  assert.equal(sample.panel.status, 'pass')
  assert.equal(sample.status, 'incomplete')
  close(sample.panel.standardError!, 0.5 / Math.sqrt(23))
  const last = mockVotes.at(-1)!
  const fewer = mockVotes.slice(0, -1)
  results(t)(
    'Perceptual Analysis',
    'mock count, preference, SE, verdict, fewer, duplicate',
    [
      sample.panel.n,
      sample.panel.mean,
      sample.panel.standardError,
      sample.status,
      reviewMaterialAppearance(evidence, fewer).panel.status,
      reviewMaterialAppearance(evidence, [...fewer, mockVotes[0]]).panel.status,
    ],
    [24, 0.5, 0.5 / Math.sqrt(23), 'incomplete', 'incomplete', 'invalid'],
  )
  assert.equal(reviewMaterialAppearance(evidence, fewer).panel.status, 'incomplete')
  assert.equal(reviewMaterialAppearance(evidence, [...fewer, mockVotes[0]]).panel.status, 'invalid')
  for (const exclusion of [
    { motion: false },
    { still: false },
    { author: true },
    { usedForTuning: true },
  ]) {
    const result = reviewMaterialAppearance(evidence, [...fewer, { ...last, ...exclusion }])
    assert.equal(result.panel.n, 23)
    assert.equal(result.panel.status, 'incomplete')
  }
  console.log(JSON.stringify({ test: 'A25', ...sample }))
})
