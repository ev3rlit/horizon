/** Reopen the release binaries and the sealed scripted run without starting an agent. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inventory, difference } from './public.ts'
import { plan, solutionFile, tasks } from './tasks.ts'
import { aggregate, results, store, submissions } from '../submissions.ts'
import { hashContent } from '../../../packages/capability/src/hash.ts'
import { exampleFind } from '../../../packages/capability/src/example-query.ts'
import { indexSchema, checkStatus } from '../../../packages/capability/src/index.ts'
import { readReport, key } from '../../../packages/capability/src/evidence.ts'

if (process.argv.length !== 4) throw Error('Expected <release folder> <public API audit log>')
const dir = resolve(process.argv[2])
const read = (file) => JSON.parse(readFileSync(join(dir, file)))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const { changes, conditions } = read('public/manifest.json')
const schedule = read('mock/run.json')
const report = read('mock/mock.json')
const records = readReport(join(dir, 'checks.json'))
const baseline = JSON.parse(
  readFileSync(new URL('../../../docs/features/api-document/v2/baseline.json', import.meta.url)),
)
const before = baseline.publicApi.diagnostics
const after = readFileSync(process.argv[3], 'utf8')
  .split(/\r?\n/)
  .filter((line) => line && !line.startsWith('> '))
assert.deepEqual(after.slice().sort(), before.slice().sort())
assert.deepEqual(
  conditions.map((c) => c.condition),
  ['A', 'B', 'C'],
)
assert.deepEqual(difference(conditions[0].files, conditions[1].files, 'AB'), changes.AB)
assert.deepEqual(difference(conditions[1].files, conditions[2].files, 'BC'), changes.BC)
assert.equal(new Set(conditions.map((c) => c.surface)).size, 1)
assert.equal(schedule.modelCalls, 0)
assert.equal(schedule.attempts.length, 18)
assert.equal(report.modelCalls, 0)
assert.deepEqual(report.summary, { started: 3, reached: 2, final: 1, medianMs: 300000 })

// Verify the capture log and saved files before accepting a reported score.
const inputs = Object.fromEntries(conditions.map((c) => [c.condition, 'sha256:' + c.digest]))
assert.deepEqual(schedule, plan('api-document', inputs, schedule.judge))
const path = join(dir, 'mock/objects')
const archive = store(path)
const bytes = submissions(path, new Map(), solutionFile)
const events = (file) =>
  readFileSync(join(dir, 'mock', file), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
const findings = events('findings.jsonl')
const attempts = read('mock/attempts.json')
const judge = JSON.parse(archive.get(schedule.judge))
for (const [file, id] of judge.files) {
  assert.ok(
    ['render.mts', 'pad.ts', 'tasks.ts', 'mock.mts', '../report.ts', '../submissions.ts'].includes(file),
  )
  assert.deepEqual(archive.get(id), readFileSync(new URL(file, import.meta.url)))
}
const receipts = {}
for (const finding of findings) {
  const id = hashContent([finding.evaluation, finding.bundle])
  const receipt = JSON.parse(archive.get(finding.code))
  assert.deepEqual(receipt, report.receipts[id])
  const pass =
    finding.requirement === 'behavior'
      ? receipt.errors.length === 0
      : !receipt.support.errors && !receipt.support.missing.length
  assert.equal(finding.status, pass ? 'pass' : 'fail')
  receipts[id] = receipt
}
assert.deepEqual(receipts, report.receipts)
const rows = attempts.map((attempt, i) => {
  const { attemptId, samples, reason, endMs } = attempt
  assert.equal(attemptId, 'scripted-' + tasks[i])
  assert.deepEqual(events(attemptId + '.jsonl'), [
    { kind: 'start', base: bytes.base, atMs: 0, attemptId },
    ...samples.map((sample) => ({ kind: 'capture', sample })),
    { kind: 'end', reason, atMs: endMs },
  ])
  const evaluation = hashContent([tasks[i], schedule.judge, inputs])
  for (const sample of samples) {
    assert.ok(bytes.restore(sample.bundle).has('solution/claims.json'))
    assert.ok(receipts[hashContent([evaluation, sample.bundle])])
  }
  const row = results(attempt, evaluation, ['behavior', 'support'], findings.toReversed())
  const final = samples.find((sample) => row.final === attemptId + '/' + sample.seq)
  const support = final ? receipts[hashContent([evaluation, final.bundle])].support : null
  assert.deepEqual(report.finalClaims[i], { attemptId, support })
  return row
})
assert.deepEqual(rows, report.rows)
assert.deepEqual(aggregate(rows), report.summary)

function release(file, checked) {
  const bytes = readFileSync(join(dir, file))
  const index = indexSchema.parse(JSON.parse(bytes))
  const { hash, ...body } = index
  assert.equal(hashContent(body), hash)
  const { entries, sites, checks } = index.catalog
  assert.equal(entries.length, 8)
  assert.equal(checks.length, records.size)
  const outcomes = {}
  for (const check of checks) {
    assert.equal(checkStatus(check).status, checked ? 'matched' : 'unverified')
    if (!checked) continue
    assert.deepEqual(check.result, records.get(key(check)).result)
    const event = check.result.observed.outcome
    outcomes[event] = (outcomes[event] ?? 0) + 1
  }
  return {
    hash: index.hash,
    fileHash: sha(bytes),
    entries: entries.length,
    sites: sites.length,
    checks: checks.length,
    outcomes,
  }
}
const P1 = release('P1.json', false)
const P2 = release('P2.json', true)
const C = release('public/C/dist/core/api.json', true)
assert.deepEqual(C.outcomes, P2.outcomes)
assert.deepEqual(read('public/C/dist/core/api.json').catalog, read('P2.json').catalog)
const { hash: checkedHash, ...checked } = read('P2.json')
for (const check of checked.catalog.checks) check.result = null
assert.equal(checkedHash, P2.hash)
assert.equal(hashContent(checked), P1.hash)
// Count locations, not paths through shared helpers. A public alias must
// retrieve every entry using its declaration, even via a different alias.
const aliases = new Map()
const forward = new Map()
for (const entry of checked.catalog.entries) {
  for (const { site } of entry.routes) {
    const target = checked.catalog.sites[site].target
    if (target.kind !== 'api') continue
    for (const name of [target.id, target.via]) aliases.set(name, target.id)
    if (!forward.has(target.id)) forward.set(target.id, new Map())
    const uses = forward.get(target.id)
    if (!uses.has(entry.id)) uses.set(entry.id, new Set())
    uses.get(entry.id).add(site)
  }
}
let reversePairs = 0
for (const [api, canonical] of aliases) {
  const expected = forward.get(canonical)
  const page = exampleFind(checked, { api, limit: checked.catalog.entries.length, offset: 0 })
  assert.equal(page.total, expected.size, api)
  assert.deepEqual(new Set(page.items.map((i) => i.id)), new Set(expected.keys()), api)
  for (const item of page.items) assert.equal(item.callCount, expected.get(item.id).size, api)
  reversePairs += page.total
}
const queries = {
  '검은 모래': '검은 모래 지형',
  '체적 구름': '체적 구름과 물',
  '시간축 렌더링': '시간축 렌더링으로 교체',
  temporalResolve: '시간축 렌더링으로 교체',
}
const names = ['terrain', 'deferredLighting', 'cloudLayer', 'waterShading', 'temporalResolve']
const trials = conditions.map(({ condition, files, proof, digest }) => {
  const cwd = join(dir, 'public', condition)
  assert.deepEqual(inventory(cwd, condition), files)
  assert.equal(sha(JSON.stringify(files)), digest)
  const attempts = schedule.attempts.filter((a) => a.condition === condition)
  assert.equal(attempts.length, 6)
  assert.ok(attempts.every((a) => a.inputs === 'sha256:' + digest))
  const api = read('public/' + condition + '/dist/core/api.json')
  assert.equal(proof.hash, api.hash)
  assert.equal(proof.fileHash, files['dist/core/api.json'])
  function query(...args) {
    const bytes = execFileSync(
      process.execPath,
      ['artifacts/cli/dist/everlight.mjs', ...args, '--json', '--read-only'],
      { cwd, timeout: 90000, maxBuffer: 8 * 1024 * 1024 },
    )
    const { ok, value } = JSON.parse(bytes)
    assert.equal(ok, true)
    return value
  }
  const ranks = {}
  for (const [term, title] of Object.entries(queries)) {
    const { items } = query('find', 'guide', term, '--limit', '3')
    const at = items.findIndex((i) => i.id.startsWith('rendering/shore#') && i.section.startsWith(title))
    assert.equal(at >= 0, condition !== 'A', term)
    ranks[term] = at < 0 ? null : at + 1
  }
  const { items } = query(
    'describe',
    'api',
    names.join(','),
    '--module',
    '@everlight/rendering/features',
  )
  assert.equal(items.length, names.length)
  const reverse = items
    .filter((i) => i.guides?.some((g) => g.startsWith('rendering/shore#')))
    .map((i) => i.id)
  assert.equal(reverse.length, condition === 'A' ? 0 : 5)
  return {
    condition,
    files: Object.keys(files).length,
    digest,
    format: proof.format,
    hash: proof.hash,
    fileHash: proof.fileHash,
    guides: api.guides.length,
    sections: api.guides.reduce((n, g) => n + g.sections.length, 0),
    ranks,
    reverse,
  }
})
console.log(
  JSON.stringify(
    {
      node: process.version,
      typescript: read('P2.json').typescript,
      P1,
      P2,
      reversePairs,
      surface: conditions[0].surface,
      trials,
      filesChanged: { AB: changes.AB.length, BC: changes.BC.length },
      audit: { unclassified: after.length, added: 0, removed: 0 },
      mock: {
        judge: schedule.judge,
        modelCalls: report.modelCalls,
        scheduled: schedule.attempts.length,
        ...report.summary,
        finalClaims: report.finalClaims,
      },
    },
    null,
    2,
  ),
)
