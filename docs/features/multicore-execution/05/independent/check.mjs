// Independent replay from receipts. No engine, bundler or measurement adapter is loaded.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
const here = import.meta.dirname
function fixed(path, sha) {
  const raw = readFileSync(resolve(here, path))
  assert.equal(createHash('sha256').update(raw).digest('hex'), sha)
  return JSON.parse(raw)
}
const seal = 'd509cfc4ec0c4b0109c50f3c1c25c788cce4f00e2dd7ea2de1f896d6a32d7624'
const plan = fixed('fresh.json', seal)
const studies = {
  original: {
    ...fixed(
      '../../02/acceptance.json',
      '1c4c98ef0ebc0a3a7ad4ac109da367da4eb5889ab2e93c29666c40a8e2ed3e26',
    ).holdout,
    ...fixed(
      '../../02/execution-acceptance.json',
      '599f5cc81b7fe68bd11cc0491b7538c1e20aa778e6c2c9be2381744349ca4d0b',
    ).holdout,
  },
  fresh: plan.fresh,
}
const sum = (a) => a.reduce((x, y) => x + y, 0)
const q = (a, p = 0.5) => a.toSorted((x, y) => x - y)[Math.ceil(p * a.length) - 1]
const round = (x) => Number(x.toFixed(5))
function closed(port, host, width) {
  for (const name of ['used', 'pending', 'alive', 'bytes', 'retiring']) assert.equal(port[name], 0, name)
  assert.equal(port.launched, width)
  assert(port.high <= (host === 'web' ? 128 : 256) * 1024 ** 2)
}
function checkAudit(doc) {
  assert.deepEqual(doc.cfg.studies, studies)
  for (const [name, s] of Object.entries(studies)) {
    const result = doc.results[name]
    assert.equal(result.broadcast.length, 2 * s.broadcast.cases.length)
    for (const { rows, selected } of s.broadcast.cases) {
      for (const seen of [false, true]) {
        const row = result.broadcast.find((r) => r.n === rows && r.observed === seen)
        const { ticks, restoreAfter, inputs } = s.broadcast
        const values = Array.from({ length: ticks }, (_, i) => inputs[i % inputs.length])
        assert.equal(row.changes, seen ? 2 * rows * values.filter(Boolean).length : 0)
        assert.equal(row.counts[seen ? 'scalar' : selected], ticks)
        assert.equal(row.checkpoint, sum(values.slice(0, restoreAfter)))
        assert.equal(row.delta, sum(values))
      }
    }
    const w = result.worlds
    assert.equal(w.auto, 'serial')
    assert.deepEqual(w.distribution, s.worlds.distribution)
    assert.equal(w.newHandles, s.worlds.count)
    assert.equal(w.worldTicks, s.worlds.rounds * s.worlds.count)
    assert.equal(w.finalTick, s.worlds.splitTick + s.worlds.rounds)
    assert.equal(w.checkpoint, s.worlds.splitTick + s.worlds.restoreAfter)
    assert.equal(w.closed.length, 2)
    for (const end of w.closed) closed(end, doc.cfg.host, s.worlds.workers)
    for (const k of ['sessions', 'prepare']) {
      const r = result[k]
      assert.equal(r.auto, 'serial')
      assert.equal(r.effects, (s[k].owners ?? 1) * s[k].through)
      assert.equal(r.failed, Number(k === 'prepare'))
      assert(r.verified >= 2 * (r.effects + r.failed))
      closed(r.closed, doc.cfg.host, s[k].slots * r.generations.length)
    }
    const g = s.sessions.generation
    assert.deepEqual(result.sessions.generations, [g, g + 1])
    assert.deepEqual(result.sessions.assignments, [s.sessions.assignment, s.sessions.assignment])
    assert.deepEqual(result.prepare.reversed, [1, 0])
    const { reverseAt: a, retryAt: b } = s.prepare
    assert.deepEqual(result.prepare.calls, [
      [a, 'hills', 1],
      [a, 'rock', 1],
      [a, 'combine', 1],
      [b, 'hills', 1],
      [b, 'rock', 1],
      [b, 'hills', 2],
      [b, 'rock', 2],
      [b, 'combine', 2],
    ])
  }
}
function checkSide(cfg, arm, B) {
  const { family, host, n, kind, count, warm, workers } = cfg
  assert.equal(arm.elapsed.length, count)
  assert(arm.elapsed.every((v) => Number.isFinite(v) && v >= 0))
  if (family === 'meter') {
    const batched = B && kind === 'batch'
    assert.equal(arm.selection.batch, batched ? count + warm : 0)
    assert.equal(arm.selection.scalar, batched ? 0 : count + warm)
    assert.equal(arm.selection.rows, batched ? (count + warm) * n : 0)
    return 0
  }
  const serial = !B || kind === 'auto' || kind === 'worldAuto'
  const selection = arm.placement ?? arm.selection
  assert.equal(selection.selected, serial ? 'serial' : kind === 'executionProfile' ? 'sessions' : kind)
  if (B && serial) assert.equal(selection.reason, 'unmeasured')
  if (B && kind === 'executionProfile') assert.equal(selection.reason, 'measured')
  const width = serial ? 0 : workers
  closed(arm.stopped, host, width)
  assert.equal(arm.timing.length, count)
  if (family === 'execution') {
    assert.equal(arm.last, warm + count)
    assert.equal(arm.proof.grid, n * n)
    assert(
      arm.proof.verified[B ? 'B' : 'A'] >=
        2 * (warm + count) * (cfg.owners ?? (kind === 'prepare' ? 1 : 4)),
    )
  } else {
    assert.equal(arm.proof.checked, 2 * (warm + count) * n)
    assert.deepEqual(
      arm.ticks,
      Array.from({ length: warm + count }, (_, i) => 87 + i),
    )
  }
  let overlap = 0
  const seen = new Map()
  for (const [i, { front, untilReply, commit, packets }] of arm.timing.entries()) {
    assert(Math.abs(front + untilReply + commit - arm.elapsed[i]) < 0.006, 'timing conservation')
    const work = packets.filter((p) => ['advance', 'prepare', 'run'].includes(p[5]))
    assert.equal(new Set(work.map((p) => p[1])).size, width)
    for (const p of packets) {
      assert.equal(p.length, 17)
      const key = [p[1], p[2], p[3]].join('/')
      assert(p[4] > (seen.get(key) ?? 0), 'duplicate')
      seen.set(key, p[4])
      assert(p[7] > 0 && p[8] >= p[9] && p[13] >= p[12])
    }
    if (kind === 'prepare' && B) assert.equal(sum(work.map((p) => p[9])), 8 * n * n)
    if (
      work.some((p) =>
        work.some((b) => p[1] !== b[1] && Math.max(p[12], b[12]) < Math.min(p[13], b[13])),
      )
    )
      overlap++
  }
  return overlap
}
function summarize(doc) {
  const { cfg, pairs } = doc
  const [set, type] = cfg.id.split('-')
  assert.deepEqual([cfg.warm, cfg.count], plan.performance[type])
  if (set === 'candidate') {
    assert.equal(cfg.host, 'web')
    assert(plan.chrome.some(([kind, n, w]) => cfg.kind === kind && cfg.n === n && cfg.workers === w))
  } else {
    const spec = studies[set][type]
    if (type === 'broadcast') {
      assert.deepEqual(cfg.inputs, spec.inputs)
      assert.equal(
        spec.cases.find((c) => c.rows === cfg.n).selected,
        cfg.kind === 'batch' ? 'batch' : 'scalar',
      )
    } else {
      assert.equal(cfg.n, spec.grid ?? spec.count)
      assert.equal(cfg.workers, spec.slots ?? spec.workers)
      if (type === 'sessions') assert.equal(cfg.owners, spec.owners)
    }
  }
  assert.deepEqual(
    pairs.map((p) => p.order),
    plan.orders,
  )
  const p95 = [],
    p99 = [],
    speed = [],
    a = [],
    b = [],
    total = []
  let overlap = 0
  for (const { A, B } of pairs) {
    checkSide(cfg, A, false)
    overlap += checkSide(cfg, B, true)
    assert.equal(A.hash, B.hash)
    assert.equal(A.hash, pairs[0].A.hash)
    for (const [key, out] of [
      [0.95, p95],
      [0.99, p99],
    ])
      out.push(q(B.elapsed, key) / q(A.elapsed, key))
    speed.push(sum(A.elapsed) / sum(B.elapsed))
    a.push(q(A.elapsed, 0.95))
    b.push(q(B.elapsed, 0.95))
    total.push(sum(B.elapsed))
  }
  const durations = pairs.flatMap((p) => p.B.timing ?? [])
  return {
    host: cfg.host,
    id: cfg.id,
    A95us: q(a),
    B95us: q(b),
    p95: q(p95),
    p95min: Math.min(...p95),
    p95max: Math.max(...p95),
    p99: q(p99),
    speed: q(speed),
    speedMin: Math.min(...speed),
    speedMax: Math.max(...speed),
    faster95: p95.filter((x) => x < 1).length,
    fasterSum: speed.filter((x) => x > 1).length,
    overlap,
    medianTotalUs: q(total),
    ...Object.fromEntries(
      ['front', 'untilReply', 'commit'].map((k) => [
        k + '95us',
        durations.length
          ? q(
              durations.map((t) => t[k]),
              0.95,
            )
          : '',
      ]),
    ),
    bytes: sum(durations.flatMap((t) => t.packets.map((p) => p[7] + p[8]))),
    peak: Math.max(...pairs.map((p) => p.B.stopped?.high ?? p.B.selection.peakBytes)),
    clockUs: doc.resolutionUs,
  }
}
const [version = 'C2', mode = 'check'] = process.argv.slice(2)
const output =
  process.env.MC05_REPLAY === '1'
    ? resolve(here, '../../../../../dist/multicore-05/independent/replay')
    : here
const cross = new Map()
let identity
const rows = [],
  audits = {}
for (const host of plan.engines) {
  const base = resolve(output, 'raw', version, host)
  const files = readdirSync(base)
    .filter((s) => s.endsWith('.json.gz'))
    .sort()
  for (const file of files) {
    const doc = JSON.parse(gunzipSync(readFileSync(resolve(base, file))))
    assert.equal(doc.cfg.id + '.json.gz', file)
    assert.equal(doc.cfg.host, host)
    assert.equal(doc.build.seal, seal)
    assert.equal(doc.machine.node, 'v24.18.0')
    const { hashes, ...shared } = doc.build
    identity ??= shared
    assert.deepEqual(shared, identity)
    assert.equal(doc.cfg.build, shared.source)
    assert.equal(shared.p0, '9edc27b8e64484ccf5854a742d4922d1a96613324b3c1daa78d6f3f2734ca41b')
    for (const file of ['main', 'worker']) assert.match(hashes[file], /^[a-f0-9]{64}$/)
    if (version === 'C2') {
      assert.equal(doc.build.tree, plan.tree)
      assert.equal(doc.build.source, 'ac05ec48765f3d2956845ae1a0123ba9e9f2788b827618306f99f150d62338f2')
    } else assert.match(doc.build.lock, /^[a-f0-9]{64}$/)
    if (file === 'audit.json.gz') {
      checkAudit(doc)
      audits[host] = doc.results
    } else {
      rows.push(summarize(doc))
      if (!doc.cfg.id.startsWith('candidate-')) {
        const hash = doc.pairs[0].A.hash
        if (host === 'node') cross.set(doc.cfg.id, hash)
        else {
          assert.equal(cross.get(doc.cfg.id), hash, 'cross-platform mismatch: ' + doc.cfg.id)
          cross.delete(doc.cfg.id)
        }
      }
    }
  }
  assert(audits[host])
  assert.equal(files.length, version === 'C2' ? (host === 'web' ? 23 : 18) : 1)
}
assert.equal(cross.size, 0)
for (const name of Object.keys(studies))
  assert.equal(audits.node[name].worlds.final, audits.web[name].worlds.final)
if (rows.length) {
  const keys = Object.keys(rows[0])
  const tsv =
    [keys, ...rows.map((row) => keys.map((k) => (typeof row[k] === 'number' ? round(row[k]) : row[k])))]
      .map((a) => a.join('\t'))
      .join('\n') + '\n'
  const target = resolve(output, 'ratios.tsv')
  if (mode === 'write') writeFileSync(target, tsv)
  else assert.equal(readFileSync(target, 'utf8'), tsv)
}
console.log({ version, conditions: rows.length, pairs: rows.length * 5, audits: Object.keys(audits) })
