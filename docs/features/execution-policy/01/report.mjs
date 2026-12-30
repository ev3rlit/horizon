// Offline checks. The independent Python implementation reconstructs the allocator separately.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import * as cpu from '../reference/model.mjs'
const dir = resolve(process.argv[2] ?? join(import.meta.dirname, 'data'))
const sha = (x) => createHash('sha256').update(x).digest('hex')
const load = (file) => {
  const bytes = readFileSync(join(dir, file))
  return JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes)
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const pct = (xs, p) => xs.toSorted((a, b) => a - b)[Math.ceil(p * xs.length) - 1]
const emit = (...items) =>
  console.log(items.map((x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)).join('\t'))
const manifest = load('manifest.json')
assert.equal(manifest.jobs.length, manifest.limits.pairs * 2)
function zero(x) {
  for (const k of ['used', 'pending', 'retiring', 'alive', 'bytes']) assert.equal(x[k], 0, k)
}
const audits = {}
for (const host of ['node', 'web']) {
  const fingerprint = manifest.build[host]
  assert.equal(sha(JSON.stringify(load(host + '/inputs.json.gz'))), fingerprint.source)
  for (const suffix of host === 'web' ? ['', '-isolated'] : ['']) {
    const audit = load(host + '/audit' + suffix + '.json')
    assert.deepEqual(audit.hashes, fingerprint)
    if (host === 'web') assert.equal(audit.isolated, !!suffix)
    assert.deepEqual(
      audit.probes.map((p) => [p.policy, p.workers, p.d.width]),
      [
        ['G', 4, 4],
        ['U', 3, 3],
      ],
    )
    for (const probe of audit.probes) assert(probe.grids >= 128)
    assert.deepEqual(
      audit.placement.map((x) => x.resumedThrough),
      [120, 120],
    )
    assert.deepEqual(
      audit.worlds.map((x) => x.checked),
      [2040, 1200, 1200],
    )
    assert.deepEqual(
      audit.reentry.map((x) => [x.second, x.reclaimed]),
      [
        [2, 2],
        [0, 4],
      ],
    )
    zero(audit.final)
    audits[host] = audit
  }
}
const pairs = new Map()
const sessionRows = []
const summaries = []
let previous = Date.parse(manifest.created.at)
for (const job of manifest.jobs) {
  const { host, id, side, policy } = job
  const r = load(host + '/' + id + '-' + side + '.json.gz')
  for (const [key, v] of Object.entries(job)) assert.deepEqual(r[key], v)
  assert.deepEqual(r.hashes, manifest.build[host])
  assert.equal(r.logical, audits[host].logical)
  assert.equal(r.sessions.length, job.opens)
  if (host === 'web') {
    assert.equal(r.chrome, audits.web.chrome)
    assert.equal(r.isolated, false)
    assert.equal(r.visible, true)
  }
  assert(Date.parse(r.beforeRun.at) >= previous)
  previous = Date.parse(r.afterRun.at)
  zero(r.final)
  const key = host + '-' + id
  if (!pairs.has(key)) pairs.set(key, {})
  const arms = pairs.get(key)
  assert(!arms[side])
  const rounds = r.sessions.flatMap((s) => s.rounds)
  let history = {},
    accum = 0,
    workers = 0,
    overlap = 0,
    packets = 0,
    bytes = 0
  const windows = []
  for (const [i, s] of r.sessions.entries()) {
    const widths = []
    for (const d of s.decisions) {
      const ctx = cpu.resolve(
        {
          logical: r.logical,
          slots: r.capacity,
          groups: d.weights.length,
          units: d.units,
          used: d.used,
          retiring: d.retiring,
        },
        [{ name: 'execution', policy: r.policyIR }],
      )
      const selected = cpu.decide(ctx, history)
      assert.deepEqual(selected, { width: d.width, reason: d.reason })
      if (d.width && d.kind !== 'world')
        assert.deepEqual(cpu.assign(d.weights, d.width, ctx.placement), d.placement)
      widths.push(d.width)
    }
    assert.equal(s.live.used, sum(widths))
    zero(s.after)
    assert.equal(s.rounds.length, job.count)
    if (s.batch) assert.equal(s.batch.lastPublished, job.count)
    if (s.world) assert.equal(new Set(s.world.owners.map((row) => row[1])).size, widths[0] || 1)
    const first = s.decisions[0]
    const x =
      first && s.decisions.length === 1 && ['D', 'T'].includes(policy)
        ? cpu.cost({ op: first.goal }, s)
        : null
    assert.equal(x, s.score)
    history = cpu.observe(history, first, x)
    assert.deepEqual(JSON.parse(JSON.stringify(history)), s.history)
    const work = sum(s.rounds),
      total = s.open + work + s.save + s.close
    accum += total
    workers += sum(widths)
    let overlapped = 0
    const slotTime = Array(sum(widths)).fill(0)
    for (const [index, t] of s.trace.entries()) {
      packets += t.packets.length
      bytes += sum(t.packets.map((p) => p[7] + p[8]))
      if (!index || index > job.count) continue
      const active = t.packets.filter((p) => ['run', 'advance'].includes(p[5]) && p[6] > 0)
      for (const p of active) slotTime[p[1]] += p[13] - p[12]
      if (
        active.some((p) =>
          active.some((q) => p[1] !== q[1] && Math.min(p[13], q[13]) > Math.max(p[12], q[12])),
        )
      )
        overlapped++
    }
    overlap += overlapped
    windows.push(total)
    sessionRows.push([
      host,
      id,
      side,
      policy,
      i + 1,
      widths.join('+'),
      s.decisions.map((d) => d.reason).join('+'),
      x ?? '-',
      history.winner ?? '-',
      s.open,
      work,
      s.save,
      s.close,
      total,
      accum,
      pct(s.rounds, 0.95),
      overlapped,
      slotTime.map(Math.round).join(',') || '-',
    ])
  }
  assert.equal(r.final.launched, workers)
  const column = (k) => sum(r.sessions.map((s) => s[k]))
  const joint = r.sessions[0].joint
  const total = accum + r.setup + r.shutdown
  const first = r.setup + r.sessions[0].open + rounds[0]
  const active = sum(rounds),
    p95 = pct(rounds, 0.95)
  const tail = rounds.length === 120 ? sum(rounds.slice(20)) : '-'
  const row = [
    host,
    id,
    side,
    policy,
    rounds.length,
    workers,
    total,
    column('open'),
    active,
    column('save'),
    column('close'),
    first,
    p95,
    pct(rounds, 0.99),
    tail,
    overlap,
    packets,
    bytes,
    r.final.high,
    ...[0, 1].map((index) =>
      joint.length
        ? pct(
            joint.map((x) => x[index]),
            0.95,
          )
        : '-',
    ),
  ]
  summaries.push(row)
  arms[side] = { policy, total, active, p95, windows, digests: r.sessions.map((s) => s.digest) }
}
assert.equal(pairs.size, 10)
const comparisons = []
for (const [key, { A, B }] of pairs) {
  assert.deepEqual(A.digests, B.digests)
  let diff = 0
  const deltas = A.windows.map((n, i) => (diff += B.windows[i] - n))
  comparisons.push([
    key,
    A.policy,
    B.policy,
    A.total / B.total,
    A.active / B.active,
    B.p95 / A.p95,
    deltas.findIndex((x) => x <= 0) + 1 || '-',
    deltas.findLastIndex((x) => x > 0) === deltas.length - 1
      ? '-'
      : deltas.findLastIndex((x) => x > 0) + 2,
  ])
}
const tables = {
  pairs: ['case A B totalA/B roundsA/B p95B/A firstCrossover heldFrom', comparisons],
  arms: [
    'host case side policy rounds launched totalUs openUs roundsUs saveUs closeUs firstUs p95Us p99Us last100Us overlap packets bytes peakBytes worldP95Us terrainP95Us',
    summaries,
  ],
  sessions: [
    'host case side policy index workers reason scoreUs winner openUs roundsUs saveUs closeUs totalUs cumulativeUs p95Us overlap slotHandlerUs',
    sessionRows,
  ],
}
const [columns, rows] = tables[process.argv[3] ?? 'pairs']
emit(...columns.split(' '))
for (const row of rows) emit(...row)
