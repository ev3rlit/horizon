// Offline aggregation. No product code, workload execution or input selection.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const base = resolve(process.env.STEADY_OUT ?? import.meta.dirname)
const load = (file) => readFileSync(join(base, file))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const read = (file) => JSON.parse(load(file))
const plan = read('manifest.json')
const manifest = sha(load('manifest.json'))
const ms = (ns) => ns / 1e6
const median = (xs) => {
  const sorted = xs.toSorted((a, b) => a - b)
  return (sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const round = (x) => (typeof x === 'number' ? Number(x.toFixed(6)) : x)
const output = (name, text) => {
  const file = join(base, name)
  if (process.argv[2] === 'write') writeFileSync(file, text)
  else assert.equal(load(name).toString(), text, name)
}
const table = (rows) => {
  const keys = Object.keys(rows[0])
  return (
    [keys.join('\t'), ...rows.map((r) => keys.map((k) => round(r[k]) ?? '-').join('\t'))].join('\n') +
    '\n'
  )
}
function section(raw, lo, n) {
  const samples = raw.duration.slice(lo, lo + n)
  const sorted = samples.toSorted((a, b) => a - b)
  const at = (p) => ms(sorted[Math.ceil(n * p) - 1])
  const elapsed = ms(raw.offset[lo + n - 1] + samples.at(-1) - raw.offset[lo])
  const call = ms(sum(samples))
  return {
    elapsed,
    call,
    mean: call / n,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    p999: at(0.999),
    worst: at(1),
    throughput: (1000 * n) / elapsed,
    gap: elapsed - call,
  }
}
const arms = [],
  windows = [],
  pairs = [],
  groups = [],
  summary = [],
  records = [],
  cadence = []
// First business tick after which M has lower cumulative latency for every
// remaining prefix. A tie is not a win. Warm-up counts in both timelines.
function leads(serial, multi, phase) {
  const prefix = (raw, i) => raw.times.origin - raw.times[phase] + raw.offset[i] + raw.duration[i]
  const last = serial.duration.length - 1
  for (let i = last; i >= 0; i--) {
    if (prefix(serial, i) <= prefix(multi, i)) return i === last ? null : i + 2
  }
  return 1
}
const receipts = {}
const inventory = (file) => {
  const data = load(file)
  records.push(sha(data) + '  ' + file)
  return data
}
for (const id of Object.keys(plan.protocol.experiments)) {
  const buf = gunzipSync(inventory('outputs/' + id + '.json.gz'))
  receipts[id] = sha(buf)
}
function metrics(raw) {
  const { trial: t, times: d, allocations: a, samples, duration, life, offset } = raw
  const { key, runtime, id, repeat, order, side, policy, ticks, warm } = t
  const tag = { key, runtime, id, repeat, order, side, policy }
  const span = (a, b) => ms(d[b] - d[a])
  assert.equal(receipts[id], raw.receipt)
  assert.equal(raw.exit, 0)
  assert.equal(duration.length, ticks + warm)
  assert.equal(d.last, d.origin + offset.at(-1) + duration.at(-1))
  const limit = side === 'M' ? t.width : 0
  assert.equal(a.prime.launched, limit)
  assert.equal(a.open.launched, 0)
  assert.equal(a.open.reused, limit)
  assert.equal(a.closed.activeSlots, limit)
  assert.equal(life.created, life.ended)
  assert.equal(life.created, limit)
  for (const k of ['used', 'retiring', 'live', 'idle', 'pending', 'bytes'])
    assert.equal(samples.at(-1)[k], 0)
  const intervals = []
  for (let i = 0; i < ticks; i += plan.protocol.window) {
    const part = {
      ...tag,
      first: i + 1,
      last: i + plan.protocol.window,
      ...section(raw, warm + i, plan.protocol.window),
    }
    windows.push(part)
    intervals.push(part)
  }
  const first = d.origin + offset[0] + duration[0]
  // Compare the first 120 warm-up calls with the earlier short study. The
  // cadence split is descriptive, not an instrumented checkpoint duration.
  if (id === 'E2') {
    const hits = [],
      rest = []
    for (let i = warm; i < warm + ticks; i++) {
      const slot = raw.publicNumbers[i] % 64 === 1 ? hits : rest
      slot.push(duration[i])
    }
    const p99 = section(raw, warm, ticks).p99
    cadence.push({
      ...tag,
      aligned: hits.length,
      remaining: rest.length,
      alignedMedian: ms(median(hits)),
      remainingMedian: ms(median(rest)),
      alignedAboveP99: hits.filter((x) => ms(x) > p99).length,
      otherAboveP99: rest.filter((x) => ms(x) > p99).length,
    })
  }
  return {
    ...tag,
    workers: limit,
    reused: a.open.reused,
    load: raw.loadMs,
    compile: span('start', 'compiled'),
    attach: span('attach', 'attached'),
    cold: span('cold', 'coldReady'),
    park: span('park', 'parked'),
    prepare: span('cold', 'parked'),
    open: span('open', 'ready'),
    setup: ms(d.origin - d.ready + offset[0]),
    first: ms(first - d.open),
    firstTick: ms(duration[0]),
    warm: section(raw, 0, warm).elapsed,
    initial120: section(raw, 0, 120).mean,
    endWarm120: section(raw, warm - 120, 120).mean,
    ...section(raw, warm, ticks),
    first1000: intervals[0].mean,
    last1000: intervals.at(-1).mean,
    save: span('save', 'saved'),
    close: span('close', 'closed'),
    shutdown: span('shutdown', 'ended'),
    full: span('attach', 'ended'),
    rssMiB: Math.max(...samples.map((x) => x.rss)) / 2 ** 20,
    rssWarmMiB: samples.find((x) => x.phase === 'warm').rss / 2 ** 20,
    rssLastMiB: samples.filter((x) => x.phase === 'run').at(-1).rss / 2 ** 20,
  }
}
for (const row of plan.rows) {
  const { key, id, runtime, repeat, order } = row
  const ledger = JSON.parse(inventory('ledger/' + key + '.json'))
  assert.equal(ledger.manifest, manifest)
  const entries = {},
    raws = {}
  for (const side of ['S', 'M']) {
    const raw = JSON.parse(gunzipSync(inventory('data/' + key + '-' + side + '.json.gz')))
    raws[side] = raw
    assert.equal(raw.manifest, manifest)
    assert.deepEqual(raw.trial, { ...row, side, policy: side === 'S' ? 'S' : row.multi })
    entries[side] = metrics(raw)
    arms.push(entries[side])
  }
  const { S, M } = entries
  pairs.push({
    key,
    runtime,
    id,
    repeat,
    order,
    serial: S.mean,
    multi: M.mean,
    changePct: 100 * (M.mean / S.mean - 1),
    speed: S.elapsed / M.elapsed,
    p95Ratio: M.p95 / S.p95,
    p99Ratio: M.p99 / S.p99,
    fullSpeed: S.full / M.full,
    leadOpen: leads(raws.S, raws.M, 'open'),
    leadCold: leads(raws.S, raws.M, 'cold'),
  })
}
for (const runtime of ['node', 'bun'])
  for (const id of Object.keys(plan.protocol.experiments)) {
    const inGroup = (row) => row.id === id && row.runtime === runtime
    for (const side of ['S', 'M']) {
      const trial = arms.filter((x) => inGroup(x) && x.side === side)
      assert.equal(trial.length, 4)
      const med = Object.fromEntries(
        Object.keys(trial[0])
          .filter((k) => typeof trial[0][k] === 'number' && k !== 'repeat')
          .map((k) => [k, median(trial.map((x) => x[k]))]),
      )
      summary.push({ runtime, id, side, policy: trial[0].policy, ...med })
    }
    const runs = pairs.filter(inGroup),
      speeds = runs.map((x) => x.speed)
    const rs = summary.slice(-2)
    groups.push({
      runtime,
      id,
      pairs: runs.length,
      workers: rs[1].workers,
      meanChangePct: 100 * (rs[1].mean / rs[0].mean - 1),
      speed: median(speeds),
      low: Math.min(...speeds),
      high: Math.max(...speeds),
      multiFaster: speeds.filter((x) => x > 1).length,
      lowerP95: runs.filter((x) => x.p95Ratio < 1).length,
      lowerP99: runs.filter((x) => x.p99Ratio < 1).length,
      lowerFull: runs.filter((x) => x.fullSpeed > 1).length,
    })
  }
assert.equal(arms.length, 48)
for (const [name, rows] of Object.entries({ arms, windows, pairs, summary, groups, cadence }))
  output(name + '.tsv', table(rows))
output('record.sha256', records.join('\n') + '\n')
console.log(table(groups))
