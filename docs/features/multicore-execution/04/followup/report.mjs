// Independently read every applicable receipt. A gate failure with no receipt
// is distinct from either a measurement failure or a successful reproduction.
import assert from 'node:assert/strict'
import { join, relative } from 'node:path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { summarize } from '../metrics.mjs'
import {
  work,
  calibration,
  here,
  get,
  registered,
  budget,
  blocked,
  tasks,
  hash,
  knownFiles,
  stable,
  quantile,
} from './study.mjs'
import { checkClock, checkReport } from './evidence.mjs'
import { quiet } from './window.mjs'
import { aggregate, pairRow, detail } from './stats.mjs'
import { split, finishDiagnostics, scenarios } from '../../02/followup/paths.mjs'
const mode = process.argv[2] ?? '--check'
assert(['--save', '--progress', '--check'].includes(mode))
knownFiles()
const results = registered()
const clock = get(calibration)
const usable = checkClock(clock)
const records = budget(results)
const summary = [],
  pairs = [],
  arms = [],
  world = [],
  sensitivity = [],
  outcomes = {},
  inputs = [calibration],
  periods = []
let count = 0,
  waiting = 0
for (const t of tasks) {
  const key = { phase: t.phase, host: t.host, case: t.id }
  const doc = results[t.id + '@' + t.phase]
  const blockedBy = blocked(t, results, clock)
  if (blockedBy.length) {
    assert(!doc, 'blocked condition was measured ' + t.name)
    if (t.host === 'node' && blockedBy.some((id) => !results[id + '@P0']?.complete)) waiting++
    outcomes[t.name] = 'withheld'
    summary.push({ ...key, status: 'withheld', because: blockedBy.join(',') })
    continue
  }
  if (!doc?.complete) {
    waiting++
    summary.push({ ...key, status: !doc ? 'waiting' : doc.error ? 'failed' : 'incomplete' })
    console.log(t.name, 'unavailable', doc?.error?.message ?? '', doc?.pairs.length ?? 0)
    continue
  }
  checkReport(t, doc)
  assert(
    doc.meta.scripts['collect.mjs'] &&
      doc.meta.scripts['probe.mjs'] &&
      doc.meta.scripts['evidence.mjs'] &&
      doc.meta.scripts['window.mjs'],
  )
  if (t.host === 'node') assert(quiet(doc.meta.window))
  const status = t.same ? (stable(doc.pairs).pass ? 'stable' : 'unstable') : summarize(doc).status
  assert(['stable', 'unstable', 'pass', 'miss', 'unresolved'].includes(status))
  outcomes[t.name] = status
  inputs.push(t.file)
  const stats = aggregate(t, doc)
  summary.push({ ...key, status, ...stats })
  console.log(t.name, status, stats.within ?? '-', stats.p95.toFixed(4), stats.speed.toFixed(4))
  const start = Date.parse(doc.meta.started.at),
    end = Date.parse(doc.pairs.at(-1).stopped.at)
  assert(start >= Date.parse(clock.stopped.at))
  if (!t.same && t.host === 'node') {
    for (const control of tasks.filter((u) => u.same)) {
      const prior = results[control.id + '@P0']
      assert(start >= Date.parse(prior.pairs.at(-1).stopped.at))
    }
  }
  periods.push([start, end])
  let previous = start
  for (const p of doc.pairs) {
    assert(Date.parse(p.point.at) >= previous)
    previous = Date.parse(p.stopped.at)
    const seq = { ...key, pair: p.number, order: p.order }
    pairs.push({ ...seq, ...pairRow(p) })
    count += p.A.elapsed.length + p.B.elapsed.length
    if (t.same) for (const side of 'AB') arms.push({ ...seq, ...detail(p, side, t.cfg) })
  }
  if (t.phase === 'P1') {
    const model = doc.pairs.map(split)
    for (const [i, { a, b, groups, cost, otherLongest }] of model.entries())
      world.push({ pair: i + 1, a, b, ...cost, otherLongest, ...finishDiagnostics(groups) })
    sensitivity.push(...scenarios(model))
  }
}
periods.sort((a, b) => a[0] - b[0])
for (let i = 1; i < periods.length; i++)
  assert(periods[i][0] >= periods[i - 1][1], 'overlapping processes')
const ledger = records.map((r) => {
  const { host, id } = r
  const row = {
    ...r,
    P0: outcomes['P0_' + host + '_' + id],
    P1: outcomes['P1_' + host + '_' + id],
    P2: outcomes['P2_' + host + '_' + id],
  }
  const fresh = row.P2 ?? row.P1 ?? (host === 'web' ? row.P0 : undefined)
  return { ...row, current: ['pass', 'miss', 'unresolved'].includes(fresh) ? fresh : r.status }
})
const balance = Object.fromEntries(
  ['pass', 'miss', 'unresolved'].map((s) => [s, ledger.filter((r) => r.current === s).length]),
)
console.log(
  'Clock usable',
  usable,
  'resolution',
  Math.min(...clock.consecutive.filter((v) => v > 0)),
  'empty p95',
  quantile(clock.empty, 0.95),
)
console.log(
  'follow-up',
  pairs.length,
  'pairs',
  count,
  'measured samples, pending',
  waiting,
  'remaining cases',
  balance,
)
if (mode !== '--progress') {
  assert.equal(waiting, 0, 'pending jobs')
  assert.equal(
    pairs.length,
    records.reduce((s, r) => s + r.added, 0),
  )
  const windows = join(here, 'windows.jsonl.gz')
  if (mode === '--save' && !existsSync(windows)) {
    const log = readFileSync(join(work, 'preflight.jsonl'))
    writeFileSync(windows, gzipSync(log), { flag: 'wx' })
  }
  inputs.push(windows)
  const attempted = gunzipSync(readFileSync(windows))
    .toString()
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row))
  const starts = []
  for (const t of tasks) {
    const doc = results[t.id + '@' + t.phase]
    if (!doc || t.host !== 'node') continue
    const history = attempted.filter((w) => w.name === t.name)
    assert(history.length && quiet(history.at(-1)))
    assert(Date.parse(history.at(-1).ticks.at(-1).at) <= Date.parse(doc.meta.window.started))
    starts.push({
      phase: t.phase,
      case: t.id,
      observed_windows: history.length,
      admitted: history.filter(quiet).length,
      preflight_at: history[0].started,
      ready_at: doc.meta.window.ticks.at(-1).at,
      min_idle: Math.min(...doc.meta.window.ticks.map((w) => w.idle)),
      load: doc.meta.window.load[0],
      concurrent: doc.meta.window.concurrent,
    })
  }
  assert.equal(
    starts.reduce((s, r) => s + r.observed_windows, 0),
    attempted.length,
  )
  const dir = join(here, 'tables')
  function persist(file, text) {
    const path = join(dir, file)
    if (mode === '--save' && !existsSync(path)) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(path, text, { flag: 'wx' })
    }
    assert.equal(readFileSync(path, 'utf8'), text, file)
  }
  function format(v) {
    if (typeof v !== 'number') return v ?? '-'
    assert(Number.isFinite(v))
    return Number(v.toFixed(7))
  }
  for (const [name, rows] of Object.entries({
    summary,
    pairs,
    arms,
    ledger,
    starts,
    world,
    sensitivity,
  })) {
    if (!rows.length) continue
    const keys = [...new Set(rows.flatMap(Object.keys))]
    const body = [keys, ...rows.map((r) => keys.map((k) => format(r[k])))]
      .map((row) => row.join('\t') + '\n')
      .join('')
    persist(name + '.tsv', body)
  }
  persist(
    'receipts.sha256',
    inputs.map((file) => hash(file) + '  ' + relative(here, file) + '\n').join(''),
  )
}
