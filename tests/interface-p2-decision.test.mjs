import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decideP2 } from '../scripts/interface-intent/decision.mjs'
import { verify } from '../scripts/interface-intent/p2-protocol.mjs'

const saved = verify()
const limit = saved.upperNs

test('P2 04A · the verified baseline needs no attempt if P2-A–D and regressions still pass', () => {
  const baseline = { quality: 'pass', metrics: saved }
  assert.deepEqual(decideP2(baseline, []), {
    reason: 'complete',
    used: 0,
    stalled: 0,
    best: 0,
    bestK: 0,
    upperNs: 3_904_327_500,
  })
  assert.throws(() => decideP2(baseline, [baseline]))
  for (const quality of ['fail', 'unsafe', undefined])
    assert.throws(() => decideP2({ quality, metrics: saved }, []))
  for (const metrics of [
    undefined,
    { ...saved, upperNs: limit + 1 },
    { ...saved, elapsedNs: { max: limit, median: limit + 1 } },
  ])
    assert.throws(() => decideP2({ quality: 'pass', metrics }, []))
})

// Only hypothetical inputs exercise the improvement branch. They never open a game.
const synthetic = {
  quality: 'pass',
  metrics: { K: 4, upperNs: limit, elapsedNs: { max: limit, median: limit } },
}
const pass = (K, median = limit) => ({ quality: 'pass', metrics: { K, elapsedNs: { median } } })
const judge = (...attempts) => decideP2(synthetic, attempts)

test('P2 04A · one ns over U, missing evidence and failed quality spend the budget', () => {
  const slow = pass(0, limit + 1)
  slow.metrics.upperNs = limit + 1
  for (const fail of [
    slow,
    { quality: 'pass' },
    { ...pass(0), quality: 'fail' },
    pass(-1),
    pass(0, 0),
    pass(4),
  ]) {
    const result = judge(fail, pass(4))
    assert.deepEqual(result, {
      reason: 'stalled',
      used: 2,
      stalled: 2,
      best: 0,
      bestK: 4,
      upperNs: limit,
    })
    assert.throws(() => judge(fail, pass(4), pass(0)))
  }
})

test('P2 04A · reset only after improvement, prioritize completion and stop at the first unsafe result', () => {
  const best = judge(pass(4), pass(3))
  assert.equal(best.best, 2)
  assert.equal(best.stalled, 0)
  assert.equal(judge(pass(3), pass(2), pass(0)).reason, 'complete')
  assert.equal(judge(pass(3), pass(2), pass(1)).reason, 'limit')
  const unsafe = { ...pass(0), quality: 'unsafe' }
  assert.equal(judge(unsafe).reason, 'unsafe')
  assert.throws(() => judge(unsafe, pass(0)))
})
