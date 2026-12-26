// Fixed P2 evidence. Check it without a live owner, built CLI, subprocesses or a clock.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { verify, directory } from '../scripts/interface-intent/p2-protocol.mjs'
import { hash, json } from '../scripts/interface-intent/protocol.mjs'

test('P2 04A · verify the frozen measurement inputs, all six files and the published limit', () => {
  const summary = verify()
  const context = json(directory + '/context.json')
  assert.equal(context.input.head, '3ee5714755b66b0523e364eb320b32563652c12c')
  assert.equal(context.input.driver, hash(readFileSync('scripts/interface-intent/p2-sample.mjs')))
  assert.equal(
    hash(readFileSync(directory + '/summary.json')),
    '3533904188a80eb39d8a88f1240356c713ad8dee75127f76e94f80b38d0d6681',
  )
  assert.equal(summary.K, 0)
  assert.equal(summary.elapsedNs.median, 3_149_782_500)
  assert.equal(summary.upperNs, 3_904_327_500)
})

test('P2 04A · independently count builds by request position and check the sixth largest elapsed time', () => {
  const summary = json(directory + '/summary.json')
  const ranks = [],
    excess = []
  const checks = Array(16).fill(0)
  const builds = Array(16).fill(0)
  for (let run = 1; run <= 5; run++) {
    const lines = readFileSync(directory + '/run-' + run + '.jsonl', 'utf8')
      .trimEnd()
      .split('\n')
    assert.equal(lines.length, 111)
    const rows = lines.slice(11).map((line) => JSON.parse(line))
    let k = 0
    for (const row of rows) {
      assert.equal(row.phase, 'sample')
      for (let i = 0; i < 16; i++) {
        checks[i] += row.checks[i]
        builds[i] += row.builds[i]
      }
      // Four calls per subject, alternating Ada/Bo, once on each side of the change.
      for (const start of [0, 1, 8, 9]) {
        const n = [0, 2, 4, 6].reduce((sum, j) => sum + row.builds[start + j], 0)
        assert.ok(n >= 1)
        k += Math.max(0, n - 1)
      }
    }
    excess.push(k)
    const ranked = rows.map((row) => row.elapsedNs).sort((a, b) => b - a)
    ranks.push(ranked[5])
  }
  assert.deepEqual(checks, Array(16).fill(500))
  assert.deepEqual(builds, [500, 500, 0, 0, 0, 0, 0, 0, 500, 500, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(excess, summary.excessByRun)
  assert.equal(
    excess.reduce((a, b) => a + b, 0),
    summary.K,
  )
  assert.deepEqual(ranks, summary.elapsedNs.p95)
  assert.equal(Math.max(...ranks), summary.upperNs)
  assert.equal(ranks.sort((a, b) => b - a)[2], summary.elapsedNs.median)
})
