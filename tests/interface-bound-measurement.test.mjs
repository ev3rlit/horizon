import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { verify } from '../scripts/interface-bound/verify.mjs'
import { tools } from '../scripts/interface-bound/prepare.mjs'
import { checkRow, schedule, summarize } from '../scripts/interface-bound/protocol.mjs'
import { sample } from '../scripts/interface-bound/sample.mjs'

const root = 'docs/measurements/interface-intent/bound/04a/'
const saved = (name) => readFileSync(root + name, 'utf8')

test('04A · the frozen summary covers the raw trials, both controls and the measurement code', () => {
  const digest = createHash('sha256').update(saved('summary.json')).digest('hex')
  assert.equal(digest, 'a977b85d0d99152df4a1cbc29639dc89d9760a66689fb8bba9b0902d0415053c')
  const { tools: recorded, build, direct, demo } = JSON.parse(saved('context.json'))
  assert.deepEqual(recorded, tools())
  assert.equal(build.before.preserved, true)
  assert.deepEqual(direct.recovery[1].command, demo.recovery.command)
  assert.deepEqual([demo.recovery.immediate.values.hp, demo.recovery.final.values.hp], [80, 70])
  assert.deepEqual([demo.recovery.reach, demo.recovery.at], ['met', 'missed'])
  assert.deepEqual(direct.purchase.receipt, demo.purchase.initial.receipt)
  assert.deepEqual(direct.purchase.frames, [demo.purchase.delayed, demo.purchase.fresh])
  assert.deepEqual(
    direct.purchase.frames.map((f) => [f.timeUs, f.items, f.cash]),
    [
      [20_000, 0, 12],
      [50_000, 2, 12],
    ],
  )
  const { ledger, evaluation } = demo.purchase.initial
  assert.deepEqual([ledger.requests, ledger.spent.coin, evaluation.verdict], [1, 8, 'met'])
  assert.equal(verify().K, 8000)
})

// Read the raw columns directly, without using the runner's schedule, row parser or ranking.
test('04A · sixth-largest owner times and independently counted excess agree in every process', () => {
  const report = JSON.parse(saved('summary.json'))
  const pids = new Set()
  let total = 0
  for (const input of ['recovery', 'purchase']) {
    const ranks = []
    let excess = 0
    for (let run = 1; run <= 5; run++) {
      const [header, ...lines] = saved(input + '-' + run + '.jsonl')
        .trimEnd()
        .split('\n')
      const { pid, input: actual, run: number } = JSON.parse(header)
      assert.deepEqual([actual, number], [input, run])
      pids.add(pid)
      assert.equal(lines.length, 110)
      const times = []
      let count = 0
      for (const [i, line] of lines.entries()) {
        const row = JSON.parse(line)
        assert.deepEqual(row.slice(0, 7), [i, 1, 8, 1, 9, 2, Number(input === 'purchase')])
        if (i < 10) continue
        times.push(row[8])
        count += row[4] - 1
      }
      assert.equal(count, report[input].excess[run - 1])
      excess += count
      ranks.push(times.sort((a, b) => b - a)[5])
    }
    const [max, , median, , min] = ranks.toSorted((a, b) => b - a)
    assert.deepEqual(report[input].ownerNs, { p95: ranks, median, min, max, range: max - min })
    assert.equal(report.upperNs[input], max)
    assert.equal(report[input].K, excess)
    total += excess
  }
  assert.equal(pids.size, 10)
  assert.equal(report.K, total)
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
    (runs) => runs.reverse(),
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
