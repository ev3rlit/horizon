import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { order, read, root, scratch, files, events } from './plan.mjs'
import { defaults, pilot, document, hash, manifest, initial } from './surface.mjs'
import { rules, distance, gate, rows, request, lags } from './observe.mjs'
const plan = read(join(root, 'plan.json'))
const ledger = events()
assert.deepEqual(files(), plan.files)
assert.deepEqual(
  { manifest, initial, request, lags, rules },
  {
    manifest: plan.manifest,
    initial: plan.initial,
    request: plan.request,
    lags: plan.lags,
    rules: plan.rules,
  },
)
assert.equal(ledger[0].sha256, hash(readFileSync(join(root, 'plan.json'))))
assert.deepEqual(plan.runs, order(pilot.assets))
const starts = ledger.filter((e) => e.event === 'start')
assert.deepEqual(
  starts.map((e) => e.run),
  plan.runs.map((e) => e.run),
)
assert.equal(new Set(starts.map((e) => e.actor)).size, 18)
const attempts = ledger.filter((e) => e.event === 'reserve').length
assert.ok(attempts <= 72)
assert.ok(ledger.slice(1).every((e) => starts.some((r) => r.run === e.run)))
const auditLocal = process.argv.includes('--check-boards')
const boards = auditLocal
  ? Object.fromEntries(readdirSync(scratch).map((name) => [hash(name), name]))
  : {}
const summary = []
const baselines = new Map()
const folder = join(root, 'ir')
function exact(path, doc) {
  const bytes = JSON.stringify(doc) + '\n'
  if (process.argv.includes('--export') && !existsSync(path)) writeFileSync(path, bytes, { flag: 'wx' })
  assert.equal(readFileSync(path, 'utf8'), bytes)
}
if (process.argv.includes('--export')) mkdirSync(folder, { recursive: true })
for (const row of plan.runs) {
  const { run, id, primary, independent, arm } = row
  const h = ledger.filter((r) => r.run === run)
  const start = h[0],
    end = h.at(-1)
  for (const [k, v] of Object.entries(row)) assert.equal(start[k], v)
  const reservations = h.filter((x) => x.event === 'reserve')
  const deliveries = h.filter((x) => x.event === 'deliver')
  const n = reservations.length
  assert.ok(n >= 2 && n <= 4)
  assert.deepEqual(
    h.map((e) => e.event),
    [
      'start',
      ...reservations.flatMap(() => ['reserve', 'deliver']),
      ...(arm === 'C' ? ['freeze'] : []),
      'close',
    ],
  )
  assert.deepEqual(reservations[0].params, defaults)
  assert.ok(reservations.slice(1).some((r) => JSON.stringify(r.params) !== JSON.stringify(defaults)))
  const dates = h.map((e) => Date.parse(e.utc))
  assert.ok(dates.every((d, i) => !i || d >= dates[i - 1]))
  assert.ok(end.seq >= 1 && end.seq <= n)
  if (arm === 'C') {
    assert.equal(h.at(-2).seq, end.seq)
    assert.ok(['keep', 'reject'].includes(end.decision))
  } else assert.equal(end.decision, 'keep')
  const images = h.filter((x) => x.exposure === 'board')
  assert.equal(images.length, arm === 'A' ? n : arm === 'C' ? 1 : 0)
  if (auditLocal)
    for (const e of images)
      assert.equal(hash(readFileSync(join(scratch, boards[start.actor], e.seq + '.png'))), e.sha256)
  const measured = []
  let target
  for (let i = 0; i < n; i++) {
    const seq = i + 1,
      { params, note } = reservations[i],
      delivery = deliveries[i]
    assert.equal(reservations[i].seq, seq)
    assert.equal(reservations[i].revision, row.revision)
    assert.ok(note.length >= 4)
    assert.equal(delivery.seq, seq)
    const x = read(join(root, 'results', run, seq + '.json'))
    assert.equal(hash(JSON.stringify(x)), delivery.receipt)
    assert.equal(x.seq, seq)
    assert.equal(x.run, run)
    if (i === 0) target = x.target
    assert.deepEqual(x.target, target)
    const doc = document(params, 101, x.extentM)
    assert.equal(hash(JSON.stringify(doc)), x.evaluation.document)
    assert.equal(doc.bundle.digest, x.evaluation.digest)
    assert.equal(document(params, 401, x.extentM).bundle.digest, x.proposal.digest)
    if (arm === 'A') {
      assert.equal(x.feedback, null)
      assert.equal(delivery.exposure, 'board')
    } else {
      assert.equal(delivery.exposure, 'rows')
      assert.equal(hash(JSON.stringify(x.feedback)), delivery.sha256)
      assert.deepEqual(
        x.feedback,
        rows(primary, x.target, {
          signals: { [primary]: x.feedback.candidate },
          summary: x.feedback.appearance,
        }),
      )
    }
    if (seq === 1) {
      const signature = { target, review: x.review, evaluation: x.evaluation, proposal: x.proposal }
      if (!baselines.has(id)) baselines.set(id, signature)
      assert.deepEqual(baselines.get(id), signature)
    }
    const err = (k) => distance(k, target.signals[k], x.review.signals[k])?.error ?? null
    measured.push({
      seq,
      primary: err(primary),
      independent: err(independent),
      observed: x.feedback?.error ?? null,
    })
    if (seq === end.seq) exact(join(folder, run + '.json'), doc)
  }
  const first = measured[0],
    pick = measured[end.seq - 1]
  const test = gate(first.primary, pick.primary)
  const result = {
    ...row,
    attempts: n,
    boards: images.length,
    seconds: (dates.at(-1) - dates[0]) / 1000,
    sessionSeconds: (dates.at(-1) - dates[1]) / 1000,
    choice: end.seq,
    decision: end.decision,
    initialError: first.primary,
    finalError: pick.primary,
    otherInitial: first.independent,
    otherFinal: pick.independent,
    ...test,
    measured,
  }
  summary.push(result)
}
assert.equal(baselines.size, 6)
const wins = summary.filter((x) => x.arm === 'B' && x.improved).length
const out = {
  ledgerSHA: hash(readFileSync(join(root, 'ledger.jsonl'))),
  runs: starts.length,
  attempts,
  wins,
  boards: summary.reduce((n, x) => n + x.boards, 0),
  summary,
}
exact(join(root, 'summary.json'), out)
console.table(
  summary.map((r) => [
    r.run,
    r.group,
    r.arm,
    r.choice,
    r.decision,
    ...[r.initialError, r.finalError, r.fraction, r.otherInitial, r.otherFinal].map((x) =>
      x?.toPrecision(4),
    ),
  ]),
)
console.log({ runs: out.runs, attempts, wins, boards: out.boards })
