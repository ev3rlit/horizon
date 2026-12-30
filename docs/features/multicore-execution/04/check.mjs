// Standalone reduction of immutable raw receipts. No engine or benchmark runner.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { campaigns, planned } from './campaign.mjs'
import { sealed, sha, readCondition, matrix } from './verify.mjs'
import { q, sum, summarize, compareWidth } from './metrics.mjs'

const base = import.meta.dirname
const root = join(base, 'data')
const mode = process.argv[2] ?? '--check'
assert(['--progress', '--check', '--write'].includes(mode))
const partial = mode === '--progress'
const rows = [],
  pending = [],
  windows = [],
  artifacts = [],
  revisions = new Map()
const budget = new Map()
const bundles = new Map()
const trials = new Map()
const ids = ['node', 'web']
const table = (head) => [head]
const summary = table([
  'build',
  'host',
  'case',
  'status',
  'miss',
  'a_p95_us',
  'b_p95_us',
  'p95_min',
  'p95_median',
  'p95_max',
  'p95_wins',
  'p99_min',
  'p99_median',
  'p99_max',
  'speed_min',
  'speed_median',
  'speed_max',
  'speed_wins',
  'b_vs_1worker',
  'block100_p95',
  'clock_us',
  'unresolved_pairs',
  'min_load',
  'max_load',
  'managed_sample_max_B',
  'front_us',
  'reply_window_us',
  'commit_us',
  'host_us',
  'max_worker_us',
  'overlap_rounds',
  'messages',
  'send_B',
  'reply_B',
  'transfer_B',
])
const pairs = table([
  'build',
  'host',
  'case',
  'pair',
  'order',
  't0',
  't1',
  'load0',
  'load1',
  'a_p95_us',
  'b_p95_us',
  'a_p99_us',
  'b_p99_us',
  'p95',
  'p99',
  'speed',
  'a_total_us',
  'b_total_us',
  'a_first_us',
  'b_first_us',
  'a_setup_us',
  'b_setup_us',
  'a_split_us',
  'b_split_us',
  'a_close_us',
  'b_close_us',
  'a_mem_B',
  'b_mem_B',
  'a_ending_B',
  'b_ending_B',
])
const detail = table([
  'build',
  'host',
  'case',
  'measure',
  'a_p95_us',
  'b_p95_us',
  'p95_min',
  'p95_median',
  'p95_max',
  'p95_wins',
  'p99_min',
  'p99_median',
  'p99_max',
  'speed_min',
  'speed_median',
  'speed_max',
  'speed_wins',
])
const auxiliary = table([
  'build',
  'host',
  'case',
  'test',
  'peak_B',
  'setup_us',
  'prelude_us',
  'split_us',
  'first_us',
  'handoff_us',
  'first_execution_us',
  'close_us',
  'before_B',
  'peak_sample_B',
  'after_B',
  'startup_messages',
  'startup_send_B',
  'startup_reply_B',
  'launched',
  'backlog_over_250ms',
  'max_lateness_us',
])
function dimensions(o) {
  return [o.low, o.median, o.high]
}
function values(r) {
  return [r.a, r.b, ...dimensions(r.p95), r.faster, ...dimensions(r.p99), ...dimensions(r.speed), r.wins]
}
function addDetails(key, r) {
  if (r.blocks) detail.push([...key, 'mean-100', ...values(r.blocks)])
  if (r.screen)
    for (const [view, measures] of Object.entries(r.screen))
      for (const [name, result] of Object.entries(measures))
        detail.push([...key, view + '-' + name, ...values(result)])
  if (r.jobs)
    for (const name of ['villages', 'sessions']) detail.push([...key, name, ...values(r.jobs[name])])
}
function source(key, bytes) {
  artifacts.push([sha(bytes), key])
}
const peak = (a) => Math.max(a.before ?? 0, a.peak ?? 0, a.after ?? 0)
const setup = (a) => a.setup ?? a.installed ?? a.worldOpen
const first = (a) => a.first ?? a.firstWorld
const checkpoints = table([
  'build',
  'host',
  'case',
  'pair',
  'arm',
  'sample',
  'round_us',
  'slowest_rank',
  'slots',
  'request_B',
  'reply_B',
  'first_send_to_last_reply_us',
])
const slots = table([
  'build',
  'host',
  'case',
  'arm',
  'service',
  'slot',
  'phase',
  'messages',
  'min_range',
  'max_range',
  'send_sum_B',
  'reply_sum_B',
  'transfer_sum_B',
  'worker_us_p50',
  'worker_us_p95',
  'roundtrip_us_p95',
  'receive_handler_us_p95',
])
function addWorkers(key, report) {
  for (const side of ['A', 'B']) {
    const groups = new Map()
    for (const { [side]: run, number } of report.pairs) {
      for (const [i, sample] of (run.timing ?? []).entries()) {
        const save = sample.packets.filter((p) => p[5] === 'checkpoint')
        if (save.length) {
          const elapsed = run.elapsed[i]
          checkpoints.push([
            ...key,
            number,
            side,
            i + 1,
            elapsed,
            1 + run.elapsed.filter((v) => v > elapsed).length,
            save.length,
            sum(save.map((p) => p[7])),
            sum(save.map((p) => p[8])),
            Math.max(...save.map((p) => p[14])) - Math.min(...save.map((p) => p[10])),
          ])
        }
      }
      for (const sample of [...(run.timing ?? []), ...(run.terrainTiming ?? [])]) {
        for (const p of sample.packets) {
          const bucket = [p[0] ? 'execution' : 'world', p[1], p[5]].join('/')
          if (!groups.has(bucket)) groups.set(bucket, [])
          groups.get(bucket).push(p)
        }
      }
    }
    for (const [name, rows] of [...groups].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
      const ranges = rows.map((p) => p[6])
      const worker = rows.map((p) => p[13] - p[12])
      slots.push([
        ...key,
        side,
        ...name.split('/'),
        rows.length,
        Math.min(...ranges),
        Math.max(...ranges),
        ...[7, 8, 9].map((idx) => sum(rows.map((p) => p[idx]))),
        q(worker),
        q(worker, 0.95),
        q(
          rows.map((p) => p[14] - p[10]),
          0.95,
        ),
        q(
          rows.map((p) => p[16]),
          0.95,
        ),
      ])
    }
  }
}
function addPairs(key, row, report) {
  for (const [i, p] of report.pairs.entries()) {
    const { A: a, B: b } = p
    windows.push([Date.parse(p.point.at), Date.parse(p.stopped.at), ...key, p.number])
    const stats = (v) => {
      const times = [...v.elapsed].sort((x, y) => x - y)
      return [
        times[Math.ceil((95 * times.length) / 100) - 1],
        times[Math.ceil((99 * times.length) / 100) - 1],
        v.elapsed.reduce((s, x) => s + x),
      ]
    }
    const [ap, at, as] = stats(a),
      [bp, bt, bs] = stats(b)
    const expected = [bp / ap, bt / at, as / bs]
    assert.deepEqual(
      expected,
      ['p95', 'p99', 'speed'].map((k) => row.ratio.pairs[k][i]),
      'reduction',
    )
    pairs.push([
      ...key,
      i + 1,
      p.order,
      p.point.at,
      p.stopped.at,
      p.point.load[0],
      p.stopped.load[0],
      ap,
      bp,
      at,
      bt,
      ...expected,
      as,
      bs,
      first(a),
      first(b),
      setup(a),
      setup(b),
      a.split,
      b.split,
      a.close,
      b.close,
      peak(a),
      peak(b),
      a.after,
      b.after,
    ])
    for (const side of ['A', 'B']) {
      const r = p[side],
        init = r.startup ?? r.init
      auxiliary.push([
        ...key,
        String(i + 1) + side,
        r.stopped?.high,
        setup(r),
        r.beforeSplit ?? r.prelude,
        r.split,
        first(r),
        r.handoff,
        r.firstExecution,
        r.close,
        r.before,
        r.peak,
        r.after,
        init?.packets.length,
        init && sum(init.packets.map((x) => x[7])),
        init && sum(init.packets.map((x) => x[8])),
        r.stopped?.launched,
        r.late?.length ? r.late.filter((t) => t > 250000).length : undefined,
        r.late?.length ? Math.max(...r.late) : undefined,
      ])
    }
  }
}
function record(stage, host, id, data) {
  const { report, sha256 } = data
  const { meta, cfg } = report
  const key = [stage, host, id]
  const group = [stage, host, meta.family].join('/')
  if (!bundles.has(group)) bundles.set(group, meta.hashes)
  assert.deepEqual(meta.hashes, bundles.get(group), 'same bundle per family')
  assert.equal(meta.source, campaigns[stage].source, 'build')
  if (stage !== 'A') assert.equal(meta.tree, campaigns[stage].tree, 'source inputs')
  const row = summarize(report)
  const equivalence = host + '/' + cfg.id
  if (stage === 'A') revisions.set(equivalence, [row.hash, report.pairs[0].A.oracle])
  else
    assert.deepEqual(
      [row.hash, report.pairs[0].A.oracle],
      revisions.get(equivalence),
      'output drift across revisions',
    )
  artifacts.push([sha256, 'data/' + key.join('/') + '.json.gz'])
  rows.push(row)
  addPairs(key, row, report)
  addDetails(key, row)
  addWorkers(key, report)
}
function addTrials(stage) {
  const file = join(root, stage, 'trials.json')
  if (!existsSync(file) && partial) return
  const bytes = readFileSync(file),
    rec = JSON.parse(bytes)
  assert.equal(rec.stage, stage)
  assert(rec.originalMatches && rec.remaining === 0)
  assert.deepEqual(
    rec.rows.map((r) => r.ops),
    [1, 8, 32, 128],
  )
  for (const line of rec.rows) {
    assert.equal(line.selected.selected, 'serial')
    assert.equal(line.selected.reason, 'small-workload')
    assert.deepEqual(
      line.modes.map((r) => r.requested),
      ['serial', 'parallel', 'auto'],
    )
    assert.match(line.report, /^[a-f0-9]{64}$/)
  }
  if (stage !== 'A') assert.deepEqual(rec.rows, trials.get('A'), 'trials drift')
  trials.set(stage, rec.rows)
  source('data/' + stage + '/trials.json', bytes)
}
// Each extra pair must address a recorded failure on the retained branch.
// Verification runs have no acceptance timings and cannot replace a pair.
function evidence() {
  function read(file) {
    const bytes = readFileSync(join(base, file))
    source(file, bytes)
    return bytes
  }
  read('campaigns.json')
  for (const [stage, plan] of Object.entries(campaigns)) {
    if (stage !== 'A') {
      assert(plan.decision, stage + ' disposition')
      read(plan.patch)
    }
    const log = (suffix) => read('diagnostics/' + stage + '-' + suffix).toString()
    const node = log('e8-node.txt'),
      web = log('e8-web.txt')
    assert.match(node, /^ℹ pass 24$/m)
    assert.match(node, /^ℹ fail 0$/m)
    assert.equal(web.match(/^PASS /gm)?.length, 68)
    for (const b of ['true', 'false']) assert(web.includes('W8 ' + b + ' '))
    if (stage === 'A') read('diagnostics/A-samples.json.gz')
    if (stage === 'B2') {
      read('changes/B2-bounds.test.mjs')
      assert.match(log('bounds.txt'), /^ℹ pass 23$/m)
    }
    if (stage === 'B3') assert.match(log('order.txt'), /^ℹ pass 48$/m)
    if (!['A', 'B3'].includes(stage)) continue
    const proof = JSON.parse(log('meter.json'))
    assert.equal(proof.stage, stage)
    assert.equal(proof.source, plan.source)
    assert.equal(proof.evidence.length, 15)
    const byId = new Set()
    for (const item of proof.evidence) {
      for (const id of item.ids) {
        assert(!byId.has(id))
        byId.add(id)
        const { cfg, family } = matrix('node').get(id)
        assert.equal(family, 'meter')
        assert.equal(item.steps, cfg.warm + cfg.count)
        assert.equal(item.rows, item.steps * cfg.n)
        assert.equal(item.lanes, cfg.adds ? 3 : 2)
        assert.equal(item.recorded, cfg.exclude === 'record' ? item.steps : undefined)
        for (const host of ids) {
          assert.equal(item.hash, revisions.get(host + '/' + id)[0])
        }
      }
    }
    assert.equal(byId.size, 24)
  }
}
function write(name, body) {
  if (partial) return
  const path = join(base, 'tables', name)
  if (mode === '--write') {
    mkdirSync(join(base, 'tables'), { recursive: true })
    writeFileSync(path, body)
  } else assert.equal(sha(readFileSync(path)), sha(body), name + ' out of date')
}
function format(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? Number(x.toPrecision(9)) : 'n/a'
  return x ?? ''
}
function tsv(table) {
  for (const r of table) assert.equal(r.length, table[0].length, 'column count for ' + r.slice(0, 3))
  return table.map((line) => line.map(format).join('\t')).join('\n') + '\n'
}
sealed()
assert.equal(matrix('node').size, 68)
assert.equal(matrix('web').size, 70)
for (const entry of readdirSync(root))
  if (!entry.startsWith('.')) assert(Object.hasOwn(campaigns, entry), 'unregistered stage ' + entry)
for (const stage of Object.keys(campaigns)) {
  addTrials(stage)
  for (const h of ids) {
    const path = join(root, stage, h)
    const list = planned(stage, h)
    if (existsSync(path))
      for (const f of readdirSync(path)) {
        if (partial && f.endsWith('.next')) continue
        assert(
          list.some((id) => id + '.json.gz' === f),
          'unregistered observation ' + f,
        )
      }
    for (const id of list) {
      const data = readCondition(stage, h, id)
      const rec = data?.report
      const key = h + '/' + id
      const used = (budget.get(key) ?? 0) + (rec?.pairs.length ?? 0) + (rec?.pending ? 1 : 0)
      budget.set(key, used)
      assert(used <= 20, key + ' exceeded 20 pairs')
      if (!rec?.complete) {
        pending.push([stage, h, id, rec?.pairs.length, rec?.error?.message])
        continue
      }
      record(stage, h, id, data)
    }
  }
}
for (const row of rows) {
  compareWidth(row, rows)
  const p = row.parts
  summary.push([
    row.stage,
    row.platform,
    row.id,
    row.status,
    row.thresholds.join(','),
    ...values(row.ratio),
    row.widthRatio,
    row.blocks?.p95.median,
    row.clock,
    row.unresolved,
    row.minLoad,
    row.maxLoad,
    row.bytes,
    p?.front,
    p?.window,
    p?.commit,
    p?.host,
    p?.maxWorker,
    p?.overlap,
    p?.packets,
    p?.sent,
    p?.reply,
    p?.transferred,
  ])
}
windows.sort((a, b) => a[0] - b[0])
for (const [index, w] of windows.entries()) {
  assert(Number.isFinite(w[0]) && w[1] >= w[0])
  if (index) assert(windows[index - 1][1] <= w[0], 'overlapping pairs ' + w.slice(2))
}
for (const stage of Object.keys(campaigns))
  for (const h of ids) {
    const group = rows.filter((s) => s.platform === h && s.stage === stage)
    const count = (k) => group.filter((r) => r.status === k).length
    console.log(
      stage,
      h,
      group.length,
      'conditions',
      count('pass'),
      'pass',
      count('record'),
      'record',
      count('miss'),
      'miss',
      count('unresolved'),
      'unresolved',
      count('incomplete'),
      'waiting',
    )
    for (const r of group)
      if (['miss', 'unresolved', 'incomplete'].includes(r.status))
        console.log(
          ' ',
          r.id,
          r.thresholds.join('/'),
          ...['p95', 'p99', 'speed'].map((k) => r.ratio[k].median.toFixed(3)),
        )
  }
console.log(
  rows.length,
  'complete',
  windows.length,
  'pairs',
  sum(rows.map((s) => s.cfg.count * 10)),
  'measured samples',
  Math.max(...budget.values()),
  'max pairs/condition',
  pending.length,
  'outstanding',
)
for (const item of pending) if (item[3] !== undefined) console.log('pending', ...item)
if (!partial) assert.equal(pending.length, 0, 'incomplete campaign')
if (!partial) evidence()
const decisions = table([
  'host',
  'case',
  ...Object.keys(campaigns),
  'evidence_build',
  'status',
  'miss',
  'pairs_used',
  'pairs_left',
])
for (const a of rows.filter((r) => r.stage === 'A')) {
  const history = rows.filter((r) => r.id === a.id && r.platform === a.platform)
  let applied = a
  for (const attempt of history.slice(1)) {
    assert.equal(applied.status, 'miss', '04B may retest only misses: ' + a.platform + '/' + a.id)
    if (campaigns[attempt.stage].adopted) applied = attempt
  }
  const count = budget.get(a.platform + '/' + a.id)
  decisions.push([
    a.platform,
    a.id,
    ...Object.keys(campaigns).map((name) => history.find((r) => r.stage === name)?.status),
    applied.stage,
    applied.status,
    applied.thresholds.join(','),
    count,
    20 - count,
  ])
}
if (!partial) {
  const counts = {}
  for (const row of decisions.slice(1)) {
    const status = row.at(-4)
    counts[status] = (counts[status] ?? 0) + 1
  }
  console.log('Evidence from retained builds', counts)
}
write('decisions.tsv', tsv(decisions))
write('checkpoints.tsv', tsv(checkpoints))
write('summary.tsv', tsv(summary))
write('pairs.tsv', tsv(pairs))
write('details.tsv', tsv(detail))
write('resources.tsv', tsv(auxiliary))
write('workers.tsv', tsv(slots))
write('observations.sha256', artifacts.map(([hash, file]) => hash + '  ' + file + '\n').join(''))
