import test from 'node:test'
import assert from 'node:assert/strict'
import { compareBands, inspectBands } from './bands-report.mjs'

test('Scaling all contrasts keeps the same weights but changes RMS', () => {
  const result = compareBands([1, 2, 1], [4, 8, 4])
  assert.equal(result.tv, 0)
  assert.equal(result.fineSource, 0.75)
  assert.equal(result.fineDelta, 0)
  assert.equal(result.generatedRms, 2 * result.sourceRms)
  assert.equal(result.missing, null)
  assert.equal(result.excess, null)
})
test('Swapping source and candidate reverses the signed deficit but not total variation', () => {
  const first = [5, 2, 0, 1],
    last = [1, 2, 4, 1]
  const a = compareBands(first, last)
  const b = compareBands(last, first)
  assert.equal(a.tv, 0.5)
  assert.equal(b.tv, a.tv)
  assert.equal(a.fineDelta, -0.5)
  assert.equal(b.fineDelta, 0.5)
  assert.deepEqual([a.missing, a.excess, b.missing, b.excess], [2, 8, 8, 2])
})
test('Uniform planes have a separate mass. No scale is inferred for a constant field', () => {
  assert.deepEqual(compareBands([0, 0], [0, 0]), { flat: 'both', tv: 0 })
  assert.deepEqual(compareBands([0, 0], [1, 0]), { flat: 'source', tv: 1 })
  assert.deepEqual(compareBands([1, 0], [0, 0]), { flat: 'generated', tv: 1 })
  for (const b of [
    [0, 0, 0],
    [0, -1],
    [NaN, 0],
    [0, Infinity],
  ])
    assert.throws(() => compareBands([0, 0], b))
})
test('Raw buffer identity, signs, observer, grid and TV must agree with the prior observation', () => {
  const observation = {
    id: 'check',
    family: 'F01',
    revision: 'fixed',
    browser: 'same',
    script: 'grid',
    sourceHash: 's',
    basisHash: 'b',
    width: 64,
    height: 64,
    extentM: [1, 1],
    transfer: 'checked',
    observer: 'a'.repeat(64),
    source: { luma: [5, 2, 1], normal: null },
    samples: ['before', 'after'].map((side, i) => ({
      backend: 'webgpu',
      side,
      key: 'r' + i,
      digest: 'd' + i,
      raw: 'h' + i,
      luma: [1, 2, 5],
      normal: null,
    })),
  }
  const base = {
    ...observation,
    source: { negativeZ: 1 },
    samples: observation.samples.map((s) => ({ ...s, diagnostics: { lumaEnergyTV: 0.5 } })),
  }
  assert.equal(inspectBands(observation, base).luma.after.missing, 2)
  for (const mutate of [
    (x) => {
      x.samples[1].raw = x.samples[0].raw
    },
    (x) => {
      x.samples.reverse()
    },
    (x) => {
      x.observer = 'unknown'
    },
    (x) => {
      x.samples[0].luma = [0, 1]
    },
    (x) => {
      x.samples[0].luma = [0, 1, 0]
    },
    (x) => {
      x.samples[0].normal = [0, 0, 0]
    },
    (x) => {
      x.extentM[0] = 2
    },
    (x) => {
      x.transfer = 'pending'
    },
  ]) {
    const copy = structuredClone(observation)
    mutate(copy)
    assert.throws(() => inspectBands(copy, base))
  }
})
