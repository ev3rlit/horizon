import test from 'node:test'
import { strict as assert } from 'node:assert'
import { frequency, describe } from './impact.mjs'
const sample = (l, n, s) => ({
  status: 'fail',
  reasons: s < 80 ? ['frequency.below80'] : [],
  scores: [88, s],
  diagnostics: { lumaEnergyTV: l, normalEnergyTV: n },
})
test('the two energy discrepancies impose independent ceilings on frequency at one grid', () => {
  const bright = frequency(sample(0.5873582, 0.2648335, 57.39042))
  assert.equal(bright.cause, 'luminance')
  assert.equal(bright.luminanceCeiling, 70.63209)
  assert.equal(frequency(sample(0.04, 0.7, 63)).cause, 'normal')
  assert.equal(frequency(sample(0.5, 0.6, 45)).cause, 'both')
  assert.equal(frequency(sample(0.3, 0.2, 75)).cause, 'joint')
  assert.equal(frequency(sample(0.40000002, 0.23999998, 68)).cause, 'boundary')
  assert.equal(frequency(sample(0.2, 0.2, 80)).cause, 'within')
  assert.throws(() => frequency(sample(0.2, 0.3, 95)))
  assert.throws(() => frequency(sample(0.2, null, 90)))
})
test('missing grades cannot become improvements or frequency failures by coercion', () => {
  const unknown = frequency({ status: 'incomplete', emss: null, scores: [null, null], diagnostics: {} })
  const r = describe([
    { ...unknown, control: null, low: 'pass', status: 'incomplete' },
    {
      ...frequency(sample(0.04, 0.7, 63)),
      low: 'pass',
      status: 'fail',
      relief: 83,
      before: 76,
      after: 79,
      control: -2,
      reasons: 'frequency.below80',
    },
  ])
  assert.deepEqual(
    [r.n, r.complete, r.failedFrequency, r.onlyFrequency, r.decreased, r.frequencyDespiteRelief],
    [2, 1, 1, 1, 0, 1],
  )
  assert.deepEqual([r.pass128, r.lostFrom128, r.incompleteFrom128], [2, 1, 1])
})
