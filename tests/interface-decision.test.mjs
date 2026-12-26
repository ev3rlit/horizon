import assert from 'node:assert/strict'
import test from 'node:test'
import { decide } from '../scripts/interface-intent/decision.mjs'
import { verify } from '../scripts/interface-intent/measure.mjs'

// Hypothetical results only. The reference is always the saved 04A run.
const reference = verify()
const { recovery, purchase } = reference.upperNs
const pass = (K, heal = recovery, buy = purchase) => ({
  quality: 'pass',
  metrics: {
    K,
    recovery: { K: Math.floor(K / 2), ownerNs: { median: heal } },
    purchase: { K: Math.ceil(K / 2), ownerNs: { median: buy } },
  },
})
const judge = (...attempts) => decide(reference, attempts)

test('04B starts at the verified baseline and tests completion before the third-attempt limit', () => {
  assert.deepEqual(judge(), {
    reason: 'continue',
    used: 0,
    stalled: 0,
    best: 0,
    bestK: 8000,
    upperNs: { recovery: 147042, purchase: 325959 },
  })
  assert.equal(decide({ ...reference, K: 0 }, []).reason, 'complete')
  assert.equal(judge(pass(0)).reason, 'complete')
  assert.equal(judge(pass(4), pass(2), pass(0)).reason, 'complete')
  assert.equal(judge(pass(5), pass(5), pass(4)).reason, 'limit')
  assert.throws(() => judge(pass(0), pass(0)))
})

test('04B rejects one nanosecond over either limit and does not let a failed result set the best K', () => {
  const slowHeal = pass(0, recovery + 1)
  const slowBuy = pass(0, recovery, purchase + 1)
  const stop = judge(slowHeal, slowBuy)
  assert.equal(stop.reason, 'stalled')
  assert.equal(stop.bestK, 8000)
  assert.equal(stop.used, 2)
  assert.equal(
    judge({ quality: 'fail', metrics: pass(0).metrics }, { quality: 'pass' }).reason,
    'stalled',
  )
  assert.equal(judge(pass(8000), pass(8000)).reason, 'stalled')
  assert.throws(() => judge(slowHeal, slowBuy, pass(0)))
})

test('04B resets the streak on one eligible improvement and stops immediately on unsafe behavior', () => {
  const better = judge({ quality: 'fail' }, pass(7999))
  assert.equal(better.best, 2)
  assert.equal(better.stalled, 0)
  assert.equal(better.bestK, 7999)
  assert.equal(judge({ quality: 'unsafe', metrics: pass(0).metrics }).reason, 'unsafe')
  assert.throws(() => judge({ quality: 'unsafe' }, pass(0)))
})
