import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  aggregate,
  readTree,
  results,
  submissions,
  type Attempt,
  type Finding,
} from '../evals/capability/submissions.js'
import {
  assessClaims,
  plan,
  requirements,
  solutionFile,
} from '../evals/capability/api-document/tasks.js'
import { hashContent } from '../packages/capability/src/hash.js'

const repo = resolve(import.meta.dirname, '..')
const scratch = (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'api-doc-replay-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const input = 'solution/answer.ts'
test('E4: restore exact additions and removals. Mixed revisions, live writers, links and escaping paths never qualify', (t) => {
  const dir = scratch(t)
  const initial = new Map([
    [input, Buffer.from('a')],
    ['solution/old.ts', Buffer.from('original')],
  ])
  const host = submissions(dir, initial, solutionFile)
  const w = host.writer()
  w.edit('solution/old.ts', null)
  w.edit(input, 'b')
  w.edit('solution/two.ts', 'extra')
  assert.equal(host.seal().state, 'gap')
  w.close()
  const frozen = host.seal()
  assert.ok(frozen.state === 'sealed')
  assert.deepEqual(
    host.restore(frozen.bundle),
    new Map([
      [input, Buffer.from('b')],
      ['solution/two.ts', Buffer.from('extra')],
    ]),
  )
  for (const change of [null, 'third', 'b']) {
    const interrupted = host.seal(() => {
      const other = host.writer()
      other.edit(input, change)
      other.edit(input, 'b')
      other.close()
    })
    assert.equal(interrupted.state, 'gap')
  }
  assert.deepEqual(host.seal(), frozen)
  for (const bad of [
    'solution/../engine.ts',
    'solution/Answer.ts',
    '/abs.ts',
    'solution/a.ts/b.ts/..',
    'solution/a\\b.ts',
    'tsconfig.json',
    'solution/claims.js',
    'solution/answer.ts/nested.ts',
  ]) {
    const w = host.writer()
    w.edit(bad, 'no')
    w.close()
    assert.equal(host.seal().state, 'rejected')
    const fix = host.writer()
    fix.edit(bad, null)
    fix.close()
  }
  writeFileSync(join(dir, frozen.bundle.slice(7)), 'corrupt')
  assert.throws(() => host.restore(frozen.bundle), /Corrupt/)
  const path = join(dir, 'first')
  writeFileSync(path, 'x')
  linkSync(path, join(dir, 'link'))
  assert.throws(() => readTree(dir), /ordinary/)
  rmSync(join(dir, 'link'))
  symlinkSync(dir, join(dir, 'loop'))
  assert.throws(() => readTree(dir), /ordinary/)
})

test('E4: all eleven benchmark cases survive late, duplicate, resumed and reversed grading', (t) => {
  const dir = scratch(t)
  // Freeze the eleven public samples from §6 of the benchmark contract for offline replay.
  const samples = readFileSync(join(repo, 'tests/fixtures/api-document-samples.json'), 'utf8')
  type Sample = {
    id: string
    help?: number
    end: [number, Attempt['reason']]
    samples: [number, string][]
    expect: [number | null, boolean]
  }
  const cases: Sample[] = JSON.parse(samples)
  assert.equal(cases.length, 11)
  const checks = ['type', 'baseline', 'weather', 'replay']
  const evaluation = hashContent(checks)
  const records = cases.map((spec) => {
    const host = submissions(dir, new Map(), solutionFile)
    const attempt: Attempt = {
      attemptId: spec.id,
      endMs: spec.end[0] * 1000,
      reason: spec.end[1],
      samples: [],
      wallMs: 600000,
      helpMs: spec.help === undefined ? undefined : spec.help * 1000,
    }
    for (const [seconds, text] of spec.samples) {
      const writer = host.writer()
      writer.edit(input, text)
      writer.close()
      const capture = text === 'gap' ? { state: 'gap' as const, reason: 'interrupted' } : host.seal()
      attempt.samples.push({
        ...capture,
        seq: attempt.samples.length + 1,
        atMs: seconds * 1000,
        dueMs: seconds === 247 ? 240000 : seconds % 120 === 0 ? seconds * 1000 : null,
        final: seconds * 1000 === attempt.endMs,
      })
    }
    const findings: Finding[] = []
    const seen = new Set<string>()
    for (const capture of attempt.samples) {
      if (capture.state !== 'sealed' || seen.has(capture.bundle)) continue
      const { bundle } = capture
      seen.add(bundle)
      const value = host.restore(bundle).get(input)!.toString()
      checks.forEach((requirement, i) =>
        findings.push({
          requirement,
          evaluation,
          bundle,
          status: value[i] === '1' ? 'pass' : value[i] === '0' ? 'fail' : 'unknown',
          code: value[i],
        }),
      )
    }
    if (spec.id === 'regress') assert.equal(seen.size, 3)
    const grade = (rows: Finding[]) => results(attempt, evaluation, checks, rows)
    const row = grade(findings)
    assert.deepEqual([row.attqMs === null ? null : row.attqMs / 1000, row.passed], spec.expect, spec.id)
    if (spec.id === 'missing') assert.equal(row.finalStatus, 'unknown')
    if (spec.id === 'delay') assert.equal(row.gaps, 2)
    const half = Math.floor(findings.length / 2)
    const file = join(dir, spec.id + '.json')
    writeFileSync(file, JSON.stringify(findings.slice(0, half)))
    const resumed = [...JSON.parse(readFileSync(file, 'utf8')), ...findings.slice(half)]
    assert.deepEqual(
      grade(
        [...resumed, ...resumed].reverse().map((f) => ({ ...f, gradedAtMs: attempt.endMs + 90000 })),
      ),
      row,
    )
    return row
  })
  assert.deepEqual(aggregate(records.slice(0, 3)), {
    started: 3,
    reached: 2,
    final: 1,
    medianMs: 300000,
  })
})
test('E4: each support assertion needs evidence at the right scope. The schedule never starts a model', () => {
  const truth = requirements('T2')
  const falseClaim = { ...truth[0], scope: 'device', predicate: 'measured' }
  const audit = assessClaims(truth, [
    ...truth,
    falseClaim,
    falseClaim,
    { ...truth[0], value: false },
    { ...truth[0], value: 'unknown' },
  ])
  assert.equal(audit.errors, 2)
  assert.equal(audit.total, truth.length + 3)
  assert.equal(assessClaims(truth, [{ ...truth[0], refs: ['other.ts'] }]).errors, 1)
  assert.equal(assessClaims(truth, [{ ...truth[0], value: 'unknown' }]).missing.length, 4)
  const run = plan('demo', { A: hashContent(1), B: hashContent(2), C: hashContent(3) }, hashContent(4))
  assert.equal(run.modelCalls, 0)
  assert.equal(run.attempts.map((a) => a.condition).join(''), 'CABACBBACBACBCAABC')
  assert.equal(new Set(run.attempts.map((a) => a.attemptId)).size, 18)
  assert.equal(new Set(run.attempts.map((a) => [a.repeat, a.task, a.condition].join())).size, 18)
  assert.throws(() =>
    plan('duplicate', { A: hashContent(1), B: hashContent(2), C: hashContent(2) }, hashContent(4)),
  )
})

test('E4: exercise the scripted runner and grade using new processes and persisted bundles', (t) => {
  const output = join(scratch(t), 'scripted')
  const args = ['--import', 'tsx', 'evals/capability/api-document/mock.mts', '--output', output]
  if (process.env.EVERLIGHT_PUBLIC_COPIES) args.push('--public', process.env.EVERLIGHT_PUBLIC_COPIES)
  execFileSync(process.execPath, args, { cwd: repo, timeout: 240000 })
  const report = JSON.parse(readFileSync(join(output, 'mock.json'), 'utf8'))
  assert.equal(report.modelCalls, 0)
  assert.deepEqual(report.summary, { started: 3, reached: 2, final: 1, medianMs: 300000 })
  assert.equal(Object.keys(report.receipts).length, 5)
  assert.equal(report.rows[1].finalStatus, 'fail')
  assert.equal(report.rows[2].final, null)
  assert.deepEqual(
    report.finalClaims.map((row: { support: unknown }) => row.support),
    [{ errors: 0, missing: [], total: 3 }, { errors: 2, missing: ['matrix#elevation'], total: 5 }, null],
  )
})
