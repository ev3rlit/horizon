// Read-only acceptance of the evidence set, no materials sampled or new attempts scheduled.
import './audit.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { root, json, read } from './plan.mjs'
import { hash } from './surface.mjs'
const reg = root + '/regression/'
const result = read(root + '/summary.json')
const replay = read(root + '/replay.json')
const cases = result.summary
const replayed = new Map(replay.passes.map((r) => [r.run, r]))
assert.equal(replay.status, 'pass')
assert.equal(replayed.size, cases.length)
for (const row of cases) {
  const proof = replayed.get(row.run)
  assert.equal(proof.choice, row.choice)
  assert.equal(proof.decision, row.decision)
  assert.deepEqual(proof.reads, ['declaration.json', 'cpu.js'])
  assert.deepEqual(proof.lengths, [262144, 262144, 262144, 262144])
  const record = read(root + '/results/' + row.run + '/' + row.choice + '.json')
  assert.equal(proof.digest, record.evaluation.digest)
  assert.equal(proof.sha256, record.evaluation.sha256)
  assert.equal(proof.planeBytes, record.evaluation.bytes)
}
const phases = ['p0', 'p1', 'p2', 'p3'].map((p) => reg + p + '.tap')
const trace = JSON.parse(
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/spatial-analysis/trace.mjs', ...phases]),
)
assert.deepEqual(trace, read(reg + 'trace.json'))
assert.deepEqual(trace.phases, [23, 16, 21, 54])
assert.equal(trace.acceptance, 30)
for (const name of ['webgpu', 'webgl2']) {
  const { checks } = read(reg + name + '.json')
  assert.equal(checks.histograms.length, 16)
  for (const t of checks.histograms) {
    assert.equal(t.backend, name === 'webgpu' ? 'webgpu' : 'cpu')
    assert.deepEqual(t.bins, t.expected.bins)
    assert.equal(t.count, t.expected.count)
  }
  if (name === 'webgl2') assert.equal(checks.strict, 'analysis.unsupported')
}
assert.equal(read(reg + 'a11.json').status, 'pass')
const cross = read(reg + 'crosscheck.json')
assert.equal(cross.passesInB, result.wins)
assert.ok(cross.maxAbs < 1e-9 && cross.selections === 18 && cross.references === 6)
const kept = cases.filter((r) => r.arm === 'B' && r.improved && r.decision === 'keep')
assert.equal(new Set(kept.map((r) => r.id)).size, result.wins)
assert.ok(kept.length >= 3)
const decision = {
  scope: '04 development',
  status: 'complete',
  round: '04A',
  ledgerSHA: result.ledgerSHA,
  tableSHA: hash(readFileSync(root + '/summary.json')),
  replaySHA: hash(readFileSync(root + '/replay.json')),
  measured: { runs: result.runs, candidates: result.attempts, charges: null, tokens: null },
  bPassed: kept.map((r) => r.id),
  cRejected: cases.filter((r) => r.arm === 'C' && r.decision === 'reject').map((r) => r.id),
  replayed: replayed.size,
  phases: trace.phases,
  remaining: {
    development: [24 - result.runs, 96 - result.attempts],
    shared: [162 - result.runs, 1620 - result.attempts],
  },
  nextRun: null,
  round04B: 'not required',
  formal: 'not run',
  final: 'not run',
}
const path = root + '/verdict.json'
if (process.argv.includes('--record') && !existsSync(path)) json(path, decision)
assert.deepEqual(read(path), decision)
console.log(decision)
