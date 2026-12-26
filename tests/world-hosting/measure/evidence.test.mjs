// Verify only the retained 04 experiment. These tests never launch the workloads.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { compare } from './compare.mjs'
import { readRows, report, spread } from './report.mjs'
import plan from './plan.json' with { type: 'json' }

const dir = fileURLToPath(new URL('../../../docs/measurements/world-hosting/04/', import.meta.url))

test('04A contains five runs per condition, and only takeover recovery missed its target', () => {
  const groups = Object.keys(plan.groups)
  const summaries = groups.flatMap((group) => {
    const rows = report(dir, group)
    assert.equal(rows.filter(Boolean).length, plan.groups[group].cases.length)
    assert.equal(readRows(dir, group).length, plan.repeats * rows.length)
    for (const r of rows) {
      assert.ok(r.peakMiB <= plan.rssMiB)
      assert.deepEqual(r.missed, group === 'h3' ? ['recoveryMs'] : [])
    }
    return rows
  })
  assert.equal(summaries.length, 17)
  assert.equal(summaries.filter((r) => r.pass).length, 14)
})

test('04B alternates both sides, retains the saved sizes and stops after two rejected trials', () => {
  for (const n of [1, 2]) {
    const pair = compare(dir, 'h3', n)
    assert.equal(pair.adopt, false)
    assert.equal(pair.outcomes.length, 3)
    const rows = readRows(dir, pair.series)
    assert.equal(rows.length, 2 * plan.repeats * pair.outcomes.length)
    for (let i = 0; i < rows.length; i += 2) {
      const bytes = (r) => r.data.samples.map((s) => s.bytes)
      assert.deepEqual(bytes(rows[i]), bytes(rows[i + 1]))
    }
  }
  assert.throws(() => compare(dir, 'h3', 3), assert.AssertionError)
})

test('04A worker results preserve the hand-calculated stock, cash, item and output sequences', () => {
  const even = {
    states: [
      [7, 16, 1],
      [5, 8, 3],
    ],
    outputs: [1, 2],
  }
  const odd = {
    states: [
      [5, 8, 3],
      [4, 4, 4],
    ],
    outputs: [3, 1],
  }
  for (const { data } of readRows(dir, 'h5')) {
    assert.deepEqual(
      data.expected,
      Array.from({ length: data.workload.rooms }, (_, i) => (i % 2 ? odd : even)),
    )
  }
  const rows = readRows(dir, 'recovery')
  assert.deepEqual(
    rows.map((r) => r.repeat),
    [1, 2, 3, 4, 5],
  )
  assert.ok(spread(rows.map((r) => r.duration)).min > 0)
})

test('04A cancelled gRPC calls recover A, B, C once at each boundary and return every lease', () => {
  const rows = JSON.parse(readFileSync(dir + 'disconnect.json', 'utf8'))
  assert.deepEqual(
    rows.map((r) => [r.cut, r.status, r.atCut]),
    [
      ['before', 'missing', [0, 0, 0]],
      ['during', 'pending', [1, 12, 0]],
      ['after', 'completed', [3, 25, 0]],
    ],
  )
  for (const r of rows) {
    assert.deepEqual(r.recovered, [3, 25, 0])
    assert.deepEqual(r.rows, ['ready', 'terminal', 'ready'])
    assert.deepEqual([r.cancelled, r.reset, r.released], [true, 'B', true])
    assert.ok(Math.abs(r.reward - 1.03791667) < 1e-10)
  }
})
