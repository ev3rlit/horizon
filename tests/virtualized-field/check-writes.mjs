// Recompute the additional 04D gates and diagnostics without engine code or a GPU.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { summarize, compareC } from './score.mjs'

const read = (k) =>
  JSON.parse(readFileSync('docs/features/virtualized-field/evidence/04/' + k + '.json', 'utf8'))
const [a, b, c, d] = ['base', 'c1', 'c2', 'c3'].map(read)
const [base, c1, c2, c3] = [a, b, c, d].map((x) => summarize(x, a))
const previous = compareC(base, c1, c3)
const rank = (data, p) => [...data].sort((x, y) => x - y)[Math.ceil(p * data.length) - 1]
const median = (values) => rank(values, 0.5)
const source = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const verifySource = process.argv.includes('--source')
const tile = 'packages/engine/src/field/tiles.ts'
const values = (r, key) => r.cpu[key].stages.edit
const edits = (cut, key) => cut.runs.map((r) => rank(values(r, key), 0.95))
const edit = {}
for (const key of ['cpu', 'worker']) {
  const before = median(edits(c, key)),
    runs = edits(d, key),
    after = median(runs)
  const wins = runs.filter((x) => x < before).length
  edit[key] = {
    before,
    after,
    runs,
    wins,
    reduction: 1 - after / before,
    pass: after <= before * 0.8 && wins >= 4,
  }
}
const versusC2 = {}
for (const [k, x] of Object.entries(c2.metrics)) {
  const y = c3.metrics[k]
  const limit = Math.min(x.budget, x.p95.median * 1.05)
  const tail = x.p99.median * 1.05
  const wins = y.p95.runs.filter((v) => v < x.p95.median).length
  versusC2[k] = {
    wins,
    limit,
    tail,
    p95: y.p95.median,
    p99: y.p99.median,
    pass: y.p95.median <= limit && y.p99.median <= tail,
  }
}
for (const [i, r] of d.runs.entries()) {
  const before = c.runs[i]
  for (const k of ['images', 'machine', 'profile']) assert.deepEqual(r[k], before[k])
  assert.equal(r.cold.digest, before.cold.digest)
  assert.ok(r.passed >= 74)
  for (const k of ['cpu', 'worker'])
    for (const f of ['stateSha256', 'displaySha256', 'transferCount', 'transferBytes', 'workerCalls'])
      assert.deepEqual(r.cpu[k][f], before.cpu[k][f])
}
if (verifySource) {
  for (const [p, hash] of Object.entries({ ...d.fixtures, ...d.checks, ...d.inputs }))
    assert.equal(source(p), hash, p)
  for (const [p, [, hash]] of Object.entries(d.changes)) if (hash) assert.equal(source(p), hash, p)
}
const old = read('c2-write'),
  next = read('c3-write'),
  direct = read('c3-direct')
function verifyP95(run) {
  assert.equal(run.samples.length, 200)
  for (const [k, v] of Object.entries(run.p95)) {
    const rows = run.samples.map((row) => row[k] ?? 0)
    assert.ok(
      rows.every((x) => Number.isFinite(x) && x >= -1e-8),
      k,
    )
    assert.equal(rank(rows, 0.95), v, k)
  }
}
for (const [profile, cut] of [
  [old, c],
  [next, d],
]) {
  assert.equal(profile.id, cut.inputs[tile])
  assert.equal(profile.cut, cut.series)
  assert.equal(profile.cpu, d.runs[0].machine.cpu)
  assert.equal(profile.node, d.runs[0].machine.node)
  assert.equal(profile.runs.length, 5)
  for (const [mode, medians] of Object.entries(profile.medians)) {
    for (const [k, v] of Object.entries(medians))
      assert.equal(median(profile.runs.map((run) => run[mode].p95[k])), v, k)
    for (const record of profile.runs) {
      const run = record[mode]
      verifyP95(run)
      assert.equal(run.id, profile.id)
      assert.equal(run.state, d.runs[0].cpu.cpu.stateSha256)
      assert.equal(run.final, old.runs[0].content.final)
      if (mode === 'content') assert.equal(run.refs, old.runs[0].content.refs)
      if (mode === 'detail') {
        for (const row of run.samples) {
          const { edit, total, ...parts } = row
          assert.ok(Math.abs(edit - Object.values(parts).reduce((a, b) => a + b, 0)) < 1e-8)
          assert.equal(total, edit)
        }
        const n = profile === old ? 200 : 0
        assert.equal(run.counts.seal, 200 * 64)
        assert.equal(run.counts.hash ?? 0, n * 65)
        assert.equal(run.counts.encode ?? 0, n * 65)
        assert.equal(run.counts.json ?? 0, n)
        assert.equal(run.counts.compare ?? 0, n * 64)
      }
    }
  }
}
assert.equal(direct.runs.length, 5)
assert.equal(direct.cpu, next.cpu)
assert.equal(direct.node, next.node)
for (const [p, h] of Object.entries(direct.inputs)) {
  assert.equal(h, d.inputs[p] ?? d.changes[p]?.[1], p)
  if (verifySource) assert.equal(source(p), h, p)
}
for (const kind of ['replay', 'unique']) {
  for (const run of direct.runs) {
    const x = run[kind].array,
      y = run[kind].direct
    verifyP95(x)
    verifyP95(y)
    for (const k of ['state', 'final', 'changes', 'retained', 'maxResidual']) assert.equal(x[k], y[k], k)
    if (kind === 'replay') {
      assert.equal(y.state, d.runs[0].cpu.cpu.stateSha256)
      assert.equal(y.final, next.runs[0].content.final)
    }
    assert.equal(x.inspected, 32768 * 200)
    assert.equal(y.inspected, (kind === 'replay' ? 512 : 32768) * 200)
    assert.ok(y.allocated <= x.allocated && y.maxResidual <= 1e-9)
  }
  for (const path of ['array', 'direct'])
    for (const [k, v] of Object.entries(direct.medians[kind][path]))
      assert.equal(median(direct.runs.map((r) => r[kind][path].p95[k])), v)
}
const pass = previous.pass && edit.cpu.pass && Object.values(versusC2).every((x) => x.pass)
console.log(
  JSON.stringify({ pass, earlier: previous.pass, edit, versusC2, diagnostics: direct.medians }, null, 2),
)
if (!pass) process.exitCode = 1
