import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkRow, protocol, summarize } from '../scripts/interface-intent/p2-protocol.mjs'

function row(index, offset = 100) {
  return {
    index,
    phase: index < 10 ? 'warmup' : 'sample',
    setupNs: 8000,
    connectNs: 6000,
    switchNs: 20,
    elapsedNs: index < 10 ? 10000 : offset + 110 - index,
    readNs: Array.from({ length: 16 }, (_, i) => 1 + (i % 8)),
    views: [0, 1, 0, 1, 0, 1, 0, 1, 2, 3, 2, 3, 2, 3, 2, 3],
    checks: Array(16).fill(1),
    builds: [1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0],
    counts: [1, 1, 1, 1],
    excess: [0, 0, 0, 0],
    retained: [0, 2, 0, 2],
    responses: { hudFrames: 8, cliJson: 4, mcpJsonRpc: 4, mcpText: 4 },
    owner: { stock: 6, cash: 12, items: 2, requests: 1, spent: 8, reserved: 0, outputs: [2] },
  }
}
function fixture() {
  return [300, 100, 500, 200, 400].map((offset, i) => ({
    run: i + 1,
    pid: 500 + i,
    initNs: 1,
    rows: Array.from({ length: 110 }, (_, j) => row(j, offset)),
  }))
}

test('P2 04A · keep the 03 input, one order, four authorities and 16 responses', () => {
  assert.equal(protocol.control, 'c58845ae3604914f4e27be14dc69be5a915512ee3ae787f0e086eb1fac5a2a2b')
  assert.deepEqual(protocol.scopes, ['Ada-0', 'Bo-0', 'Ada-1', 'Bo-1'])
  const sample = checkRow(row(10), 10)
  assert.deepEqual([sample.hudNs, sample.cliNs, sample.mcpNs, sample.gapNs], [36, 14, 22, 108])
  const result = summarize(fixture())
  assert.equal(result.K, 0)
  assert.equal(result.checks, 8000)
  assert.equal(result.builds, 2000)
  assert.deepEqual(result.responses, { hudFrames: 4000, cliJson: 2000, mcpJsonRpc: 2000, mcpText: 2000 })
})

test('P2 04A · rank 95 of each 100 after ten warmups, then take the median and the largest p95', () => {
  const runs = fixture()
  for (const run of runs) {
    run.rows[0].builds[2] = run.rows[0].excess[0] = 40
    run.rows[0].counts[0] += 40
  }
  const result = summarize(runs)
  assert.equal(result.K, 0)
  assert.deepEqual(result.elapsedNs, {
    p95: [395, 195, 595, 295, 495],
    median: 395,
    min: 195,
    max: 595,
    range: 400,
  })
  assert.equal(result.upperNs, 595)
})

test('P2 04A · sum extra builds per scope without cancellation, including the last sample', () => {
  const runs = fixture()
  const last = runs[4].rows[109]
  last.builds[2] = 1
  last.builds[15] = 3
  last.counts = [2, 1, 1, 4]
  last.excess = [1, 0, 0, 3]
  const result = summarize(runs)
  assert.equal(result.K, 4)
  assert.deepEqual(result.excessByRun, [0, 0, 0, 0, 4])
  assert.deepEqual(
    result.scopes.map((s) => s.excess),
    [1, 0, 0, 3],
  )
  last.builds[1] = last.counts[1] = 0
  assert.throws(() => summarize(runs))
})

test('P2 04A · reject missing authorization, stale audience, false counts and impossible timing', () => {
  for (const mutate of [
    (r) => r.checks[4]--,
    (r) => (r.views[10] = 0),
    (r) => r.builds.reverse(),
    (r) => r.counts[1]++,
    (r) => r.excess[3]++,
    (r) => r.responses.mcpText--,
    (r) => r.retained[2]++,
    (r) => r.owner.outputs.push(2),
    (r) => r.owner.requests++,
    (r) => r.owner.spent++,
    (r) => (r.phase = 'warmup'),
    (r) => r.readNs.pop(),
    (r) => (r.elapsedNs = 91),
    (r) => (r.switchNs = 0),
    (r) => (r.readNs[9] = 0.5),
    (r) => r.checks.pop(),
  ]) {
    const copy = row(10)
    mutate(copy)
    assert.throws(() => checkRow(copy, 10), String(mutate))
  }
})

test('P2 04A · reject reused processes, partial runs and invalid warmups', () => {
  for (const mutate of [
    (s) => s.pop(),
    (s) => (s[2].pid = s[0].pid),
    (s) => s[1].run++,
    (s) => s[0].rows.pop(),
    (s) => s[2].rows[10].index++,
    (s) => s[4].rows[0].owner.spent++,
  ]) {
    const set = fixture()
    mutate(set)
    assert.throws(() => summarize(set), String(mutate))
  }
})
