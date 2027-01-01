// Review the closed ledgers. No sampling, image access, generation or reranking.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { audit, save } from './audit.mjs'
import { root, parent, read, sha, plan } from './plan.mjs'
import { residuals } from '../../../scripts/composable-learning/detail.mjs'
import { review } from '../../../scripts/composable-learning/review.mjs'

const result = audit(),
  p = plan()
const load = (name) => read(join(root, name + '.json'))
const replay = load('replay'),
  cross = load('crosscheck')
const old = read(join(parent, 'summary.json')).summary
assert.equal(result.runs, 6)
assert.equal(result.invalid, 0)
assert.deepEqual(result.cumulative, { runs: 24, candidates: 91, charges: null, tokens: null })
assert.deepEqual(result.remaining.development, [0, 5])
assert.ok(result.allOrdered && result.anyIrregular)
assert.deepEqual([cross.references, cross.outputs, cross.checked], [6, 24, 576])
assert.ok(cross.maxAbsolute < 1e-9)
assert.equal(replay.passes.length, 6)
assert.equal(cross.rows.length, 6)
const rows = []
for (const [i, r] of result.summary.entries()) {
  const registered = p.runs[i],
    row = cross.rows[i],
    which = row.primary
  const before = old.find((b) => b.run === r.parentRun)
  assert.deepEqual(
    [row.id, row.current.run, row.B.run, which, row.independent],
    [r.id, r.run, r.parentRun, registered.primary, registered.independent],
  )
  assert.equal(before.arm, 'B')
  assert.equal(before.id, r.id)
  assert.equal(before.finalError, row.B.errors[which])
  assert.equal(before.otherFinal, row.B.errors[row.independent])
  const target = load('results/' + r.run + '/target').target
  const doc = load('results/' + r.run + '/' + r.choice).evaluation
  const proof = replay.passes.find((x) => x.run === r.run)
  assert.deepEqual(proof.inputs, ['cpu.js', 'declaration.json'])
  for (const field of ['digest', 'bytes', 'sha256']) assert.equal(proof[field], doc[field])
  assert.equal(proof.choice, r.choice)
  assert.equal(proof.decision, r.decision)
  const current = doc.observation
  assert.deepEqual(row.current.errors, r.attempts.at(-1).errors)
  const inputs = residuals(target.signals, current.signals)
  for (const [k, v] of Object.entries(row.current.errors))
    assert.ok(Number.isFinite(v) && Math.abs(inputs['error.' + k].value - v) < 1e-10)
  // Retrospective sensitivity check only. Keep the registered outcome even if a new guard fails.
  const from = 'error.' + which
  const policy = {
    schema: 'spatial-evaluation',
    version: 1,
    checks: [
      {
        id: 'preserve',
        from,
        max: before.finalError,
        unit: inputs[from].unit,
        required: true,
      },
    ],
  }
  const checked = review(target.structure, current.structure, policy, inputs)
  assert.equal(checked.structure.status, row.current.status)
  assert.equal(r.passed, r.decision === 'keep' && checked.structure.status === 'pass')
  assert.equal(review(target.structure, current.structure).status, 'need')
  assert.equal(review(target.structure, current.structure, policy, {}).status, 'need')
  rows.push({
    id: r.id,
    run: r.run,
    baseline: r.parentRun,
    structure: checked.structure.status,
    primary: which,
    policy,
    observed: inputs[from].value,
    previous: before.finalError,
    status: checked.status,
    secondary: row.independent,
    secondaryImproved: row.current.errors[row.independent] < before.otherFinal,
  })
}
const phases = ['p0', 'p1', 'p2', 'p3'].map((x) => join(root, 'regression', x + '.tap'))
const trace = JSON.parse(
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/spatial-analysis/trace.mjs', ...phases]),
)
assert.deepEqual(trace, load('regression/trace'))
assert.deepEqual(trace.phases, [23, 16, 21, 54])
assert.equal(trace.acceptance, 30)
for (const name of ['webgpu', 'webgl2']) {
  const { checks } = load('regression/' + name)
  assert.equal(checks.histograms.length, 16)
  for (const t of checks.histograms) {
    assert.equal(t.backend, name === 'webgpu' ? 'webgpu' : 'cpu')
    assert.deepEqual(t.bins, t.expected.bins)
    assert.equal(t.count, t.expected.count)
  }
  if (name === 'webgl2') assert.equal(checks.strict, 'analysis.unsupported')
}
const view = load('regression/view')
assert.deepEqual([view.loaded, view.errors], [192, []])
assert.equal(view.loaded, view.materials * view.lights * view.panels * view.widths.length)
assert.deepEqual(load('regression/cli').outputs, { lines0: 1, lines1: 0, lag0_4: 1 })
const controls = readFileSync(join(root, 'regression/controls.tap'), 'utf8')
const totals = Object.fromEntries(
  [...controls.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gm)].map((m) => [
    m[1],
    Number(m[2]),
  ]),
)
assert.deepEqual(totals, { tests: 20, pass: 20, fail: 0, cancelled: 0, skipped: 0, todo: 0 })
assert.equal(controls.match(/^ok \d+ - /gm)?.length, totals.pass)
// Count successful reruns only once and never mix in the other checkout's full demo.
const { initial, byTestName, combined } = load('regression/root')
assert.equal(initial.tests, initial.pass + initial.fail + initial.skipped)
assert.equal(new Set(byTestName.map((r) => r.name)).size, initial.fail + initial.skipped)
assert.equal(byTestName.filter((r) => r.state === 'fail' && r.recheck === 'pass').length, initial.fail)
assert.deepEqual(combined, {
  pass: initial.pass + byTestName.filter((r) => r.recheck === 'pass').length,
  fail: byTestName.filter((r) => r.recheck === 'fail').length,
  skipped: byTestName.filter((r) => r.recheck === 'skip').length,
})
assert.deepEqual(combined, { pass: 5457, fail: 0, skipped: 2 })
const verdict = {
  scope: 'structure feasibility after 04A',
  parentSHA: p.opening.ledgerSHA,
  ledgerSHA: result.ledgerSHA,
  sampleSHA: sha(join(root, 'summary.json')),
  replaySHA: sha(join(root, 'replay.json')),
  crossSHA: sha(join(root, 'crosscheck.json')),
  structureKept: result.wins.length,
  orderedBoth: result.allOrdered,
  irregularAtLeastOne: result.anyIrregular,
  replayed: replay.passes.length,
  phases: trace.phases,
  postHoc: {
    condition: 'preserve the previous B primary error on each frozen selection',
    protected: rows.filter((r) => r.status === 'pass').length,
    secondaryImproved: rows.filter((r) => r.secondaryImproved).length,
    rows,
  },
  adoptedAsReplacements: [],
  cumulative: result.cumulative,
  remaining: result.remaining,
  stopping: 'run limit reached',
  nextRun: null,
  formal: 'not run',
  final: 'not run',
}
save('verdict', verdict)
console.log({
  regression: combined,
  controls: totals.pass,
  structure: verdict.structureKept,
  protected: verdict.postHoc.protected,
  secondaryImproved: verdict.postHoc.secondaryImproved,
  replayed: verdict.replayed,
  phases: verdict.phases,
  cumulative: verdict.cumulative,
  remaining: verdict.remaining,
})
