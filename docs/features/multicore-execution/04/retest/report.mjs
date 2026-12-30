// P3 for this sealed campaign. No benchmark imports. The first checkpoint
// is a host-clock halt, so none of the planned slots is an observation.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { get, calibration } from '../followup/study.mjs'
import { checkClock } from '../followup/evidence.mjs'
import { clockGuard, gates, budget } from '../../02/measurement/model.mjs'
import { registered, here, hash, plan, data, archive } from './schedule.mjs'
import { journal, tally } from './journal.mjs'
import { replay } from './replay.mjs'

const env = plan.environment
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const table = (dir, name) =>
  readFileSync(join(dir, name + '.tsv'), 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((row) => row.split('\t'))

export function clockStats(host, probe, samples, from = 0) {
  assert(samples.length > 0 && samples.every((t) => Number.isSafeInteger(t) && t >= 0))
  const used = samples.filter((t) => probe === 'empty' || t > 0).sort((a, b) => a - b)
  const q = (p) => used[Math.ceil((p * used.length) / 100) - 1] ?? '-'
  const at = Math.ceil((95 * used.length) / 100)
  const over = used.filter((x) => x > env.maxClockNs).length
  return {
    host,
    probe,
    first: from + 1,
    last: from + samples.length,
    samples: samples.length,
    zeros: samples.filter((t) => !t).length,
    ranked: used.length,
    min_ns: used[0] ?? '-',
    p50_ns: q(50),
    p90_ns: q(90),
    rank95: at,
    p95_ns: q(95),
    p99_ns: q(99),
    max_ns: used.at(-1) ?? '-',
    over_ns_limit: over,
    allowed_over: used.length - at,
  }
}
export function inspect() {
  const doc = registered()
  const events = journal()
  const state = replay(events, doc, data)
  const prior = get(calibration)
  assert(!checkClock(prior))
  const web = Object.fromEntries(
    ['consecutive', 'empty'].map((k) => [k, prior[k].map((x) => Math.round(1000 * x))]),
  )
  const clocks = { node: state.host.clock, web }
  const guards = Object.fromEntries(Object.entries(clocks).map(([host, c]) => [host, clockGuard(c)]))
  const clock = [],
    segments = []
  for (const [host, record] of Object.entries(clocks)) {
    for (const name of ['consecutive', 'empty']) {
      const xs = record[name]
      assert.equal(xs.length, env.clockSamples)
      clock.push(clockStats(host, name, xs))
      // Descriptive sensitivity breakdown only. Never feed segments to gates.
      for (let from = 0; from < xs.length; from += 1024)
        segments.push(clockStats(host, name, xs.slice(from, from + 1024), from))
    }
  }
  assert.equal(guards.web, doc.web.guard)
  assert.equal(guards.node, null)
  assert.deepEqual(state.stop, { reason: 'clock', no: 0 })
  assert.deepEqual(
    events.map((e) => e.kind),
    ['open', 'host', 'halt'],
  )
  assert.equal(state.checks.length, 0)
  assert.equal(tally(events).length, 0)
  assert.equal(state.rows.length, 0)
  const past = table(join(archive, 'tables'), 'decisions')
  const oldPairs = sum(past.map((r) => Number(r[9])))
  const more = sum(table(join(archive, 'followup/tables'), 'ledger').map((r) => Number(r[6])))
  assert.equal(oldPairs + more, plan.limits.historical)
  const ledger = plan.conditions.map((c) => {
    const { host, id, metric } = c
    const stage = c.requires ? 'P1' : 'P2'
    const { status, prior, stage: evidence } = doc.history[id]
    const previous = past.find((row) => row[0] === host && row[1] === id)
    assert.equal(previous[6], evidence)
    assert.equal(previous[7], status)
    const cap = budget(c, prior)
    const reason = gates(c, guards[host], state.states)
    assert.equal(reason, 'clock')
    const used = state.balances[id]?.used ?? prior
    const added = used - prior
    return {
      host,
      id,
      metric,
      evidence,
      previous: status,
      stage,
      admission: reason,
      control: 'not-run',
      product: 'not-run',
      trace: 'not-run',
      added,
      total: used,
      unused: cap.added - added,
      cap: cap.cap,
      retained: status,
    }
  })
  const totals = {
    start: events[0].start,
    opened: events[0].at,
    halted: events.at(-1).at,
    prior: oldPairs,
    followup: more,
    added: sum(ledger.map((x) => x.added)),
    total: oldPairs + more + tally(events).length,
    nodeUnused: sum(ledger.filter((x) => x.host === 'node').map((x) => x.unused)),
    webUnused: sum(ledger.filter((x) => x.host === 'web').map((x) => x.unused)),
  }
  for (const label of ['pass', 'miss', 'unresolved', 'record'])
    totals[label] = past.filter((row) => row[7] === label).length
  assert.equal(totals.nodeUnused + totals.webUnused, plan.limits.maxNew)
  assert.equal(totals.total, plan.limits.historical)
  return { clock, segments, ledger, totals }
}
function render(rows) {
  const columns = Object.keys(rows[0])
  return [columns, ...rows.map((row) => columns.map((k) => row[k]))]
    .map((row) => row.join('\t') + '\n')
    .join('')
}
if (import.meta.main) {
  const mode = process.argv[2]
  assert(['--write', '--check'].includes(mode))
  const { clock, segments, ledger, totals } = inspect()
  const dir = join(here, 'tables')
  if (mode === '--write') mkdirSync(dir, { recursive: true })
  function emit(name, text) {
    const path = join(dir, name)
    if (mode === '--write') writeFileSync(path, text)
    assert.equal(readFileSync(path, 'utf8'), text, name)
  }
  for (const [name, rows] of Object.entries({ clock, segments, ledger, totals: [totals] }))
    emit(name + '.tsv', render(rows))
  const files = [
    'registration.json',
    'data/events.jsonl',
    'data/host.json.gz',
    'tables/clock.tsv',
    'tables/segments.tsv',
    'tables/ledger.tsv',
    'tables/totals.tsv',
  ]
  emit('receipts.sha256', files.map((file) => hash(join(here, file)) + '  ' + file + '\n').join(''))
  console.log('P0 clock gate (ns), node and previous web')
  console.log(render(clock).trimEnd())
  console.log('P1/P2 withheld; P3 rechecked', JSON.stringify(totals))
}
