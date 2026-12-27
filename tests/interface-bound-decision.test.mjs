import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { decide } from '../scripts/interface-bound/decision.mjs'
import { verify } from '../scripts/interface-bound/verify.mjs'

// Only read stored files. No new timing runs, including from the full test suite.
const reference = verify()
const { recovery, purchase } = reference.upperNs
const root = 'docs/measurements/interface-intent/bound/'
const saved = (file) => readFileSync(root + file, 'utf8')

test('04B · the single recorded candidate reaches zero within both frozen 04A limits', () => {
  const checksum = createHash('sha256').update(saved('04b-1/summary.json')).digest('hex')
  assert.equal(checksum, '43c27b0317dc19cd461f1347dde161821fa1073d8e09e74d1d7b653e32dfb3e2')
  const a = JSON.parse(saved('04a/context.json'))
  const b = JSON.parse(saved('04b-1/context.json'))
  for (const key of ['tools', 'environment', 'protocol', 'schedule', 'direct', 'demo'])
    assert.deepEqual(b[key], a[key], key)
  assert.deepEqual(b.manifest.files, a.manifest.files)
  assert.equal(b.build.before.js, a.build.before.js)
  assert.notEqual(b.build.off.js, a.build.off.js)
  const metrics = verify('04b-1')
  for (const input of ['recovery', 'purchase']) {
    const ranks = []
    for (let run = 1; run <= 5; run++) {
      const file = input + '-' + run + '.jsonl'
      const rows = saved('04b-1/' + file)
        .trimEnd()
        .split('\n')
        .slice(1)
        .map((line) => JSON.parse(line))
      assert.equal(rows.length, 110)
      for (const [i, row] of rows.entries())
        assert.deepEqual(row.slice(0, 7), [i, 1, 8, 1, 1, 2, Number(input === 'purchase')])
      ranks.push(
        rows
          .slice(10)
          .map((row) => row[8])
          .sort((x, y) => y - x)[5],
      )
    }
    const median = ranks.toSorted((x, y) => x - y)[2]
    assert.deepEqual(metrics[input].ownerNs.p95, ranks)
    assert.equal(metrics[input].ownerNs.median, median)
    assert.ok(median <= reference.upperNs[input])
    assert.equal(metrics[input].K, 0)
  }
  assert.deepEqual(decide(reference, [{ quality: 'pass', metrics }]), {
    reason: 'complete',
    used: 1,
    stalled: 0,
    best: 1,
    bestK: 0,
    upperNs: reference.upperNs,
  })
})

// Exercise the other stopping paths with synthetic candidates only.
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
    upperNs: { recovery: 363083, purchase: 3715792 },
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
