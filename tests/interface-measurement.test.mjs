import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { decide } from '../scripts/interface-intent/decision.mjs'
import { verify } from '../scripts/interface-intent/measure.mjs'
import {
  base,
  checkRow,
  hash,
  json,
  schedule,
  summarize,
} from '../scripts/interface-intent/protocol.mjs'
import { sample } from '../scripts/interface-intent/sample.mjs'

test('04A saved controls, all ten raw runs and the two frozen limits agree without remeasurement', () => {
  const summary = verify()
  const context = json(base + '/04a/context.json')
  assert.equal(hash(readFileSync('scripts/interface-intent/sample.mjs')), context.driver)
  assert.equal(summary.K, 8000)
  assert.deepEqual(summary.upperNs, { recovery: 147042, purchase: 325959 })
  for (const { input, run } of schedule) {
    const lines = readFileSync(base + '/04a/' + input + '-' + run + '.jsonl', 'utf8')
      .trimEnd()
      .split('\n')
      .slice(1)
    const rows = lines.map((line) => JSON.parse(line))
    assert.equal(rows.length, 110)
    assert.ok(rows.every((row) => row[3] === 1 && row[4] === 9))
    // A second calculation uses the sixth largest value among the 100 timed samples.
    const times = rows
      .slice(10)
      .map((row) => row[8])
      .sort((a, b) => b - a)
    assert.equal(times[5], summary[input].ownerNs.p95[run - 1])
    assert.equal(summary[input].excess[run - 1], 800)
  }
})

test('04B-1 retained one evaluation and both frozen limits across all ten recorded runs', () => {
  const reference = verify()
  const metrics = verify('04b-1')
  const baseline = json(base + '/04a/context.json')
  const current = json(base + '/04b-1/context.json')
  assert.equal(current.head, '30d34dbf3e16498d7f32e3e41743fb87a919b974')
  assert.equal(current.build.off.ref, current.head)
  assert.equal(metrics.recovery.ownerNs.median, 124750)
  assert.equal(metrics.purchase.ownerNs.median, 251791)
  for (const key of ['driver', 'environment', 'protocol', 'demo', 'direct'])
    assert.deepEqual(current[key], baseline[key])
  for (const { input, run } of schedule) {
    const rows = readFileSync(base + '/04b-1/' + input + '-' + run + '.jsonl', 'utf8')
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => JSON.parse(line))
    assert.equal(rows.length, 110)
    for (const [index, row] of rows.entries())
      assert.deepEqual(row.slice(0, 7), [index, 1, 8, 1, 1, 2, Number(input === 'purchase')])
    const times = rows
      .slice(10)
      .map((row) => row[8])
      .sort((a, b) => b - a)
    assert.equal(times[5], metrics[input].ownerNs.p95[run - 1])
    assert.equal(metrics[input].excess[run - 1], 0)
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

// Made-up times in descending order. No products, workers or real measurement sets.
function synthetic() {
  return schedule.map(({ input, run }, position) => {
    const shop = input === 'purchase'
    const base = (shop ? 1000 : 0) + [500, 200, 700, 300, 100][run - 1]
    const rows = Array.from({ length: 110 }, (_, i) => {
      const time = i < 10 ? 99999 : base + 110 - i
      return [
        i,
        1,
        8,
        1,
        i < 10 ? 51 : shop ? 1 : 9,
        2,
        Number(shop),
        30,
        time,
        10,
        20,
        40,
        50,
        60,
        70,
        ...(shop ? [10, 20, 30, 60] : []),
      ]
    })
    return { input, run, pid: position + 1, initNs: 1000, rows }
  })
}

test('04A excludes warmup and ranks each process before taking the per-input median and maximum', () => {
  const result = summarize(synthetic())
  assert.deepEqual(result.recovery.ownerNs, {
    p95: [595, 295, 795, 395, 195],
    median: 395,
    min: 195,
    max: 795,
    range: 600,
  })
  assert.equal(result.purchase.ownerNs.max, 1795)
  assert.equal(result.purchase.replicaNs.median, 60)
  assert.equal(result.recovery.replicaNs, undefined)
  assert.deepEqual(result.recovery.excess, [800, 800, 800, 800, 800])
  assert.equal(result.K, 4000)
  assert.equal(result.purchase.K, 0)
})

test('04A counts the commit once and charges excess separately per sample', () => {
  const runs = synthetic()
  runs[1].rows[10][3] = 2
  runs[1].rows[10][4] = 2
  runs[1].rows[11][4] = 4
  assert.equal(summarize(runs).purchase.K, 4)
  const row = runs[1].rows[10]
  row[3] = 0
  assert.throws(() => checkRow('purchase', 10, row))
})

test('04A rejects missing, duplicate, stale, inconsistent or unclocked data including warmups', () => {
  for (const change of [
    (runs) => runs.pop(),
    (runs) => (runs[0].pid = runs[1].pid),
    (runs) => (runs[0].run = 2),
    (runs) => runs[0].rows.pop(),
    (runs) => (runs[0].rows[1] = runs[0].rows[0]),
    (runs) => (runs[0].rows[1][1] = 0),
    (runs) => (runs[0].rows[1][2] = 7),
    (runs) => (runs[0].rows[1][5] = 3),
    (runs) => (runs[0].rows[1][8] = NaN),
    (runs) => runs[1].rows[10].pop(),
    (runs) => (runs[1].rows[10][18] = 59),
  ]) {
    const runs = synthetic()
    change(runs)
    assert.throws(() => summarize(runs))
  }
})

test('04A reads eight times after one action, balances controls, and closes on a mismatch', () => {
  const calls = []
  let read, changeAt
  const session = {
    apply: () => {
      calls.push('apply')
      return { requests: 1 }
    },
    read: () => ({ commit: 1, condition: ++read !== changeAt }),
    stats: () => ({
      evaluatedCommit: 1,
      evaluations: 3 + read,
      commitEvaluations: 1 + read,
      records: 2,
      inputs: 0,
      deliveryFailures: 0,
    }),
    check: () => [],
    close: () => calls.push('close'),
  }
  const cases = {
    open: () => {
      read = 0
      return session
    },
    before: () => {
      calls.push('before')
      return [41, 51]
    },
    off: () => {
      calls.push('off')
      return [42, 52]
    },
    expected: { plan: { requests: 1 } },
  }
  for (const i of [0, 1]) {
    const row = sample(i, cases)
    assert.equal(read, 8)
    assert.deepEqual(row.slice(0, 7), [i, 1, 8, 1, 9, 2, 0])
    assert.deepEqual(row.slice(-4), [41, 42, 51, 52])
  }
  changeAt = 5
  assert.throws(() => sample(2, cases))
  assert.deepEqual(calls, [
    'apply',
    'before',
    'off',
    'close',
    'apply',
    'off',
    'before',
    'close',
    'apply',
    'close',
  ])
})
