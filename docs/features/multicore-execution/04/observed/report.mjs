// Offline only. The run is controlled by collect.mjs. This reader cannot open
// a host or change an observation, and reports every registered role separately.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { journal, load } from '../retest/journal.mjs'
import { knownHistory } from '../retest/schedule.mjs'
import { registry, here, read, hash, folder, queue, plan, details } from './plan.mjs'
import { check } from './validate.mjs'
import { summarize, analyze, sum, clock } from './metrics.mjs'
import { diagnostics, worldCosts, villageTrace, webWindows } from './detail.mjs'
import { villageTable } from './villages.mjs'

export function series(host, reg) {
  const dir = folder(host),
    events = journal(dir),
    list = queue[host]
  const beginning = events[0],
    end = events.at(-1)
  assert.equal(beginning.kind, 'open')
  assert.equal(beginning.host, host)
  assert.equal(beginning.registry, hash(registry))
  assert.equal(beginning.until, beginning.started + 1000 * (reg.timing[host] - reg.timing.reserve))
  assert.equal(end.kind, 'closed', 'campaign is still open')
  assert.equal(end.reason, end.count === list.length ? 'planned' : 'time')
  assert.equal(events.length, 3 * end.count + 2)
  const records = [],
    processes = new Set()
  for (let i = 0; i < end.count; i++) {
    const slot = list[i]
    const [request, pending, complete] = events.slice(3 * i + 1, 3 * i + 4)
    assert.deepEqual([request.kind, pending.kind, complete.kind], ['request', 'pending', 'complete'])
    assert([request, pending, complete].every((e) => e.no === slot.no))
    assert.equal(complete.ref.file, 'pair-' + slot.no + '.json.gz')
    assert(pending.at < beginning.until)
    const d = load(dir, complete.ref)
    assert.equal(d.registry, beginning.registry)
    const identity = d.pid + '/' + d.origin
    assert(!processes.has(identity), 'process reused')
    processes.add(identity)
    assert(d.origin >= request.at - 2)
    assert(Date.parse(d.opened.at) >= request.at && Date.parse(d.before.at) <= pending.at)
    assert(Date.parse(d.after.at) <= complete.at)
    assert(d.arms[slot.order[0]].start.at >= pending.at)
    assert(d.arms[slot.order[1]].end.at <= complete.at)
    check(slot, d, reg)
    records.push({ record: d, times: { request, pending, complete } })
  }
  return { records, beginning, end }
}
export function render(rows) {
  const columns = Object.keys(rows[0])
  const text = (x) => (x === null ? '-' : typeof x === 'number' ? Number(x.toFixed(9)) : x)
  const lines = rows.map((row) => {
    assert.deepEqual(Object.keys(row), columns)
    return columns.map((k) => {
      const v = text(row[k])
      assert(v !== undefined && (typeof v !== 'number' || Number.isFinite(v)), k)
      return v
    })
  })
  return [columns, ...lines].map((xs) => xs.join('\t') + '\n').join('')
}
export async function reduce(host) {
  const reg = read(registry)
  assert.deepEqual(reg.queue, queue)
  for (const [name, h] of Object.entries(reg.sources)) assert.equal(hash(join(here, name)), h)
  const { records, beginning, end } = series(host, reg)
  const pairs = [],
    arms = [],
    overlaps = [],
    world = [],
    stages = [],
    clocks = [],
    proofs = []
  for (const { record, times } of records) {
    const { slot } = record
    const result = analyze(record, times)
    pairs.push(result.pair)
    arms.push(...result.arms)
    for (const point of ['pre', 'post'])
      clocks.push({ host, no: slot.no, point, ...clock(record[point]) })
    overlaps.push(...diagnostics(record))
    world.push(...worldCosts(record))
    stages.push(...villageTrace(record))
    proofs.push({
      host,
      no: slot.no,
      pid: record.pid,
      origin: record.origin,
      started: record.before.at,
      stopped: record.after.at,
      program: record.bundle,
      main: record.hashes.main,
      worker: record.hashes.worker ?? '-',
      verified: record.pair.A.hash,
    })
  }
  const history = knownHistory()
  const ledger = plan.conditions
    .filter((c) => c.host === host)
    .map((c) => {
      const { id } = c
      const used = pairs.filter((row) => row.id === id)
      const counter = (role) => used.filter((row) => row.role === role).length
      const prior = history[id].prior
      const planned = queue[host].filter((s) => s.id === id).length
      assert(used.length <= planned)
      return {
        host,
        id,
        prior,
        aa: counter('AA'),
        bb: counter('BB'),
        product: counter('AB'),
        diagnostic: counter('trace'),
        added: used.length,
        total: prior + used.length,
        remaining: planned - used.length,
        samples: used.length * 2 * details(id).cfg.count,
      }
    })
  const clockBudget = reg.timing[host] * 1000
  assert(end.at - beginning.started <= clockBudget)
  const totals = [
    {
      host,
      opened: beginning.started,
      closed: end.at,
      elapsed_ms: end.at - beginning.started,
      planned: queue[host].length,
      observed: pairs.length,
      warmups: sum(records.map(({ record }) => 2 * record.cfg.warm)),
      samples: sum(arms.map((x) => x.count)),
      control: sum(ledger.map((r) => r.aa + r.bb)),
      product: sum(ledger.map((r) => r.product)),
      diagnostic: sum(ledger.map((r) => r.diagnostic)),
      reason: end.reason,
    },
  ]
  assert.equal(sum(ledger.map((x) => x.samples)), totals[0].samples)
  const tables = { totals, ledger, summary: summarize(pairs), pairs, arms, clocks, proofs }
  if (host === 'node') {
    tables.world = world
    tables.phases = stages
    tables.traces = overlaps
    tables.villages = await villageTable(records.map((x) => x.record))
  } else {
    tables.windows = records.flatMap(({ record }) => webWindows(record))
  }
  return { tables, refs: records.map(({ times }) => times.complete.ref) }
}
export async function report(host, mode) {
  assert(['node', 'web'].includes(host))
  assert(['--write', '--check'].includes(mode))
  const { tables, refs } = await reduce(host)
  const dest = join(here, 'tables')
  if (mode === '--write') mkdirSync(dest, { recursive: true })
  function emit(name, content) {
    const file = join(dest, name)
    if (mode === '--write') writeFileSync(file, content)
    assert.equal(readFileSync(file, 'utf8'), content, name)
  }
  const files = [
    'run.json',
    'data-' + host + '/events.jsonl',
    ...refs.map((x) => 'data-' + host + '/' + x.file),
  ]
  for (const [key, rows] of Object.entries(tables)) {
    if (!rows.length) continue
    const name = host + '-' + key + '.tsv'
    emit(name, render(rows))
    files.push('tables/' + name)
  }
  emit(host + '.sha256', files.map((f) => hash(join(here, f)) + '  ' + f + '\n').join(''))
  console.log(JSON.stringify(tables.totals[0]))
  for (const x of tables.summary.filter((r) => r.role === 'AB' && r.order === 'both')) {
    console.log(
      x.id,
      x.pairs,
      'pairs',
      'p50 us',
      x.a50,
      x.b50,
      'p95 us',
      x.a95,
      x.b95,
      'primary median',
      x.metric,
      x[x.metric],
      'faster',
      x.wins,
    )
  }
}
if (import.meta.main) {
  const [mode, host] = process.argv.slice(2)
  for (const h of host ? [host] : ['node', 'web']) await report(h, mode)
}
