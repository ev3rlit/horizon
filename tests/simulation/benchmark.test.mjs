import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Simulation } from '../../packages/engine/src/simulation/driver.ts'
import { benchmark } from '../../examples/training/benchmark.mjs'
import {
  compareRows,
  compareReport,
  schedule,
  verdict,
  budgets,
} from '../../examples/training/compare.mjs'

test('the comparison localizes reordered attacks, masked actions, dropped rows and duplicates', () => {
  const world = new Simulation('comparison')
  const start = world.reset({ seed: 71, arena: { damage: 100 } })
  const frame = world.step(start.token, { blue: 1, red: 1 })
  world.dispose()
  assert.equal(frame.reason, 'draw')
  const rows = [
    { slot: 0, round: 1, frame },
    { slot: 1, round: 1, frame },
  ]
  assert.equal(compareRows(rows, rows.toReversed()), 2)
  assert.throws(() => compareRows(rows, [rows[0]]), /length/)
  assert.throws(() => compareRows(rows, [rows[1], rows[1]]), /duplicate/)
  const reordered = structuredClone(rows)
  reordered[0].frame.events.reverse()
  assert.throws(() => compareRows(rows, reordered), /events\.0/)
  const masked = structuredClone(rows)
  masked[0].frame.views.blue.mask[0] = false
  assert.throws(() => compareRows(rows, masked), /mask\.0/)
})

test('eligible world/worker/batch combinations alternate order within the fixed five-pair cap', () => {
  const setup = {
    seed: 71,
    limit: 120,
    worlds: [1, 64, 256],
    workers: [1, 2, 4, 8],
    batch: [1, 16, 64],
    paths: ['serial', 'pool', 'grpc', 'policy'],
    warmup: 10,
    seconds: 60,
    pairs: 5,
    rounds: 1,
  }
  const cases = schedule(setup)
  assert.equal(cases.length, 5 * (4 + 2 * 3 * 13))
  assert.deepEqual(
    cases.filter((c) => c.worlds === 64 && c.workers === 2 && c.route === 'grpc').map((c) => c.batch),
    [1, 16, 64, 64, 16, 1, 1, 16, 64, 64, 16, 1, 1, 16, 64],
  )
  for (const invalid of [
    { pairs: 6 },
    { worlds: [0] },
    { batch: [1, 1] },
    { warmup: 11 },
    { seconds: 61 },
    { rounds: 0 },
  ]) {
    assert.throws(() => schedule({ ...setup, ...invalid }), /benchmark/)
  }
})

test('adoption needs four paired wins, a median gain beyond spread and both resource limits', () => {
  const sample = (transitionsPerSec) => ({ transitionsPerSec, p95Ms: 10, peakBytes: 1024 })
  const base = [98, 99, 100, 101, 102].map(sample)
  const alt = [110, 111, 112, 113, 90].map(sample)
  assert.deepEqual(verdict(base, alt), { wins: 4, gain: 11, spread: 4, withinBudget: true, adopt: true })
  assert.equal(verdict(base, [200, 200, 200, 1, 1].map(sample)).adopt, false)
  assert.equal(verdict(base, [101, 102, 104, 104, 104].map(sample)).adopt, false)
  assert.equal(verdict(base, [...alt.slice(1), { ...alt[0], p95Ms: budgets.p95Ms + 1 }]).adopt, false)
  assert.equal(
    verdict(base, [...alt.slice(1), { ...alt[0], peakBytes: budgets.peakBytes + 1 }]).adopt,
    false,
  )
  assert.throws(() => verdict(base, alt.slice(1)), /pairs/)
})

test('serial smoke closes one episode, resets only after the terminal observation, and cannot approve a candidate', async () => {
  const report = await benchmark({
    worlds: '1',
    workers: '1',
    batch: '1',
    routes: 'serial',
    rounds: '11',
  })
  const [row] = report.rows
  assert.deepEqual(
    [row.ticks, row.transitions, row.episodes, row.resetCalls, row.checked],
    [132, 11, 1, 1, 11],
  )
  assert.deepEqual(compareReport(report), [{ group: 'serial/1/0', eligible: false, adopt: false }])
  for (const patch of [
    { job: { ...row.job, batch: 16 } },
    { device: { ...row.device, os: 'other' } },
    { stepCalls: 1 },
    { transitions: 12 },
    { checked: 10 },
    { ticks: 131 },
    { failures: 1 },
    { discarded: 1 },
    { remainingWorlds: 1 },
    { queued: 1 },
    { first: { ...row.first, input: { ...row.first.input, atUs: 8334 } } },
    { subscriptions: 1 },
    { remainingWorkers: 1 },
    { free: 0 },
    { ticksPerSec: row.ticksPerSec + 1 },
    { episodesPerSec: -1 },
    { rssAfterBytes: row.peakBytes + 1 },
    { roundP99Ms: -1 },
    { validationMs: null },
    { warmupMs: 1 },
    { coldMs: row.totalMs },
  ]) {
    assert.throws(() => compareReport({ ...report, rows: [{ ...row, ...patch }] }), /benchmark/)
  }
})

test('isolated measurements preserve the pair order, device and independent memory counters', async () => {
  const report = await benchmark({ worlds: '1', workers: '1', batch: '1', routes: 'serial', pairs: '2' })
  assert.equal(report.plan.isolated, true)
  assert.deepEqual(
    report.rows.map((r) => r.job.pair),
    [1, 2],
  )
  assert.deepEqual(report.rows[0].first, report.rows[1].first)
  assert.throws(() => compareReport({ ...report, rows: report.rows.toReversed() }), /order/)
  assert.equal(report.results[0].eligible, false)
})

test('the recorded five pairs are reproducible offline and incomplete wire proofs cannot pass', () => {
  const url = new URL('../../docs/measurements/simulation/04/paired.json', import.meta.url)
  const report = JSON.parse(readFileSync(url, 'utf8'))
  const [result] = compareReport(report)
  assert.deepEqual(
    [result.group, result.eligible, result.wins, result.adopt],
    ['grpc/64/2', true, 5, true],
  )
  assert.deepEqual([result], report.results)
  for (const isolated of [false, undefined, 'true']) {
    const [shared] = compareReport({ ...report, plan: { ...report.plan, isolated } })
    assert.equal(shared.eligible, false)
    assert.equal(shared.adopt, false)
  }
  const row = report.rows[1]
  // Never trust the cached adoption flag. Even the fastest row needs a
  // complete replay, an isolated measurement window and a released pool.
  for (const patch of [
    { wireChecked: row.worlds },
    { warmupMs: 9999 },
    { transitionsPerSec: row.transitionsPerSec * 2 },
    { resets: row.resets + 1 },
    { reused: row.reused - 1 },
    { sendBytes: row.sendBytes - 1 },
    { queued: 1 },
  ]) {
    const rows = report.rows.with(1, { ...row, ...patch })
    assert.throws(() => compareReport({ ...report, rows }), /benchmark/)
  }
  const expensive = { ...row, p95Ms: 251, p99Ms: 251, roundP95Ms: 252, roundP99Ms: 252 }
  const [over] = compareReport({ ...report, rows: report.rows.with(1, expensive) })
  assert.equal(over.adopt, false)
  assert.equal(over.withinBudget, false)
})
