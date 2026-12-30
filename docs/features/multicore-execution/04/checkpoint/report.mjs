// Validate all pairs, then aggregate each arm's 100 complete rounds. A ratio
// compares the two members of one pair before summarising across pairs.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sha } from '../verify.mjs'
import { here, work, read, hash } from './prepare.mjs'

const mode = process.argv[2]
assert(['--record', '--check', '--preview'].includes(mode))
const data = join(here, 'data')
const raw = (path) => JSON.parse(gunzipSync(readFileSync(path)))
const prior = raw(join(here, '../observed/data-node/pair-61.json.gz')).pair.B
const { builds } = read(join(here, 'builds.json'))
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const sorted = (xs) => xs.toSorted((a, b) => a - b)
function median(xs) {
  const ys = sorted(xs),
    m = Math.floor(ys.length / 2)
  return ys.length % 2 ? ys[m] : (ys[m - 1] + ys[m]) / 2
}
const pct = (xs, p) => sorted(xs)[Math.ceil((xs.length * p) / 100) - 1]
const pairRows = [],
  summary = [],
  files = {}
function save(name, bytes) {
  const path = join(here, name)
  if (mode === '--record' && !existsSync(path)) writeFileSync(path, bytes, { flag: 'wx' })
  if (bytes) assert.deepEqual(readFileSync(path), Buffer.from(bytes), name)
  files[name] = hash(path)
}
function measured(run, web) {
  assert.deepEqual(run.ticks, prior.ticks)
  assert.deepEqual(run.commits, prior.commits)
  assert.equal(run.hash, prior.hash)
  assert.equal(run.bytes, prior.bytes)
  assert.equal(run.resume.commit, 208)
  assert.equal(run.placement.selected, 'resident')
  assert.equal(run.placement.reason, 'measured')
  assert.deepEqual(run.placement.owners, prior.placement.owners)
  assert.equal(run.stopped.launched, 4)
  for (const k of ['used', 'bytes', 'pending', 'alive', 'retiring']) assert.equal(run.stopped[k], 0)
  const t = run.timing
  assert.equal(t.length, 100)
  const elapsed = t.map((r) => r.elapsed)
  const events = []
  let window = 0
  const ids = new Set()
  for (const [i, row] of [...t, run.save].entries()) {
    assert(row.elapsed > 0 && Number.isFinite(row.elapsed))
    if (i < 100) assert(web ? row.hostCpu === null : Number.isFinite(row.hostCpu) && row.hostCpu >= 0)
    assert(
      row.managed > 0 &&
        row.managed <= run.stopped.high &&
        run.stopped.high <= (web ? 128 : 256) * 1048576,
    )
    const checkpoint = i === 20 || i === 84 || i === 100
    const jobs = row.packets
    const phases = [...(checkpoint ? ['checkpoint'] : []), ...(i === 100 ? [] : ['run', 'finish'])]
    assert.equal(jobs.length, 4 * phases.length)
    for (const [j, phase] of phases.entries()) {
      const group = jobs.slice(j * 4, j * 4 + 4)
      assert.deepEqual(sorted(group.map((p) => p[1])), [0, 1, 2, 3])
      for (const p of group) {
        assert(!ids.has(p[4]))
        ids.add(p[4])
        assert.equal(p[0], 0)
        assert.equal(p[2], 1)
        assert.equal(p[5], phase)
        assert.equal(p[6], phase === 'run' ? 25 : 0)
        assert(
          p[7] > 0 && p[8] > 0 && p[10] >= 0 && p[11] >= p[10] && p[14] <= p[15] && p[15] <= row.elapsed,
        )
      }
    }
    if (checkpoint && i < 100) {
      events.push(row)
      window +=
        Math.min(...jobs.filter((p) => p[5] === 'run').map((p) => p[10])) -
        Math.min(...jobs.map((p) => p[10]))
    }
  }
  const periodic = sum(events.map((r) => r.elapsed))
  const result = {
    open: run.open,
    p50: pct(elapsed, 50),
    p95: pct(elapsed, 95),
    p99: pct(elapsed, 99),
    worst: Math.max(...elapsed),
    round21: elapsed[20],
    round85: elapsed[84],
    periodic,
    window,
    other98: sum(elapsed) - periodic,
    total: sum(elapsed),
    save: run.save.elapsed,
    resume: run.resume.elapsed,
    close: run.close,
  }
  if (!web) result.hostCpu = sum(events.map((t) => t.hostCpu))
  return result
}
function compare(stage, records) {
  for (const order of ['both', 'AB', 'BA']) {
    const group = records.filter((r) => order === 'both' || r.order === order)
    if (!group.length) continue
    for (const key of Object.keys(group[0].A)) {
      const a = group.map((r) => r.A[key]),
        b = group.map((r) => r.B[key])
      const saved = a.map((x, i) => x - b[i]),
        ratio = a.map((x, i) => x / b[i])
      const row = {
        stage,
        order,
        metric: key,
        n: group.length,
        before_us: median(a),
        after_us: median(b),
        saved_us: median(saved),
        saved_q25_us: pct(saved, 25),
        saved_q75_us: pct(saved, 75),
        speedup: median(ratio),
        reduction_pct: median(ratio.map((n) => 100 * (1 - 1 / n))),
        faster: saved.filter((d) => d > 0).length,
      }
      summary.push(row)
      if (order === 'both' && ['periodic', 'p99', 'total', 'save', 'resume'].includes(key))
        console.log(
          stage,
          key,
          row.n,
          ...[row.before_us, row.after_us, row.saved_us].map((x) => (x / 1000).toFixed(2)),
          row.faster,
        )
    }
  }
}
function table(rows) {
  return (
    [Object.keys(rows[0]), ...rows.map((row) => Object.values(row))]
      .map((row) => row.map((v) => (typeof v === 'number' ? Number(v.toFixed(6)) : v)).join('\t'))
      .join('\n') + '\n'
  )
}
if (mode === '--record') mkdirSync(data, { recursive: true })
let reference
for (const [stage, count, id] of [
  ['control', 4, 'B3'],
  ['pilotC1', 2, 'C1'],
  ['pilotC2', 2, 'C2'],
  ['node', 46, 'C2'],
  ['web', 8, 'C2'],
]) {
  const dir = join(work, stage),
    name = 'data/' + stage + '.json.gz'
  let group
  if (mode === '--check') group = raw(join(here, name))
  else {
    if (mode === '--preview' && !existsSync(join(dir, 'pair-1.json.gz'))) continue
    const run = read(join(dir, 'run.json')),
      records = []
    for (let i = 1; i <= count; i++) {
      const path = join(dir, 'pair-' + i + '.json.gz')
      if (mode === '--preview' && !existsSync(path)) break
      records.push(raw(path))
    }
    group = { run, records }
  }
  const { run, records } = group,
    web = stage === 'web'
  assert.equal(run.collector, hash(join(here, 'collect.mjs')))
  assert.deepEqual(run.A, builds.B3)
  assert.deepEqual(run.B, builds[id])
  assert.equal(run.host, web ? 'web' : 'node')
  assert.equal(run.order.length, count)
  const sha256 = sha(JSON.stringify(run, null, 2) + '\n')
  if (mode !== '--preview') assert.equal(records.length, count)
  const samples = records.map(({ i, run: received, pair, before, after }, j) => {
    assert.equal(i, j + 1)
    assert.equal(received, sha256)
    assert(after.timestamp > before.timestamp)
    assert.equal(pair.order, ['AB', 'BA', 'BA', 'AB'][j % 4])
    assert.equal(pair.order, run.order[j])
    if (web) assert(pair.chrome)
    const proof = [pair.image, pair.continued]
    reference ??= proof
    assert.deepEqual(proof, reference)
    const A = measured(pair.A, web),
      B = measured(pair.B, web)
    for (const [a, b] of [...pair.A.timing, pair.A.save].map((r, k) => [
      r,
      pair.B.timing[k] ?? pair.B.save,
    ])) {
      assert.equal(a.managed, b.managed)
      const layout = (x) => x.packets.map((p) => p.slice(0, 10)).sort((x, y) => x[4] - y[4])
      assert.deepEqual(layout(a), layout(b))
    }
    const info = { stage, i, order: pair.order }
    for (const [label, s] of Object.entries({ A, B }))
      pairRows.push({ ...info, label, ...s, hostCpu: s.hostCpu ?? '-' })
    return { order: pair.order, A, B }
  })
  compare(stage, samples)
  if (mode !== '--preview')
    save(name, mode === '--record' ? gzipSync(JSON.stringify(group), { level: 9 }) : undefined)
}
if (mode !== '--preview') {
  save('pairs.tsv', table(pairRows))
  save('summary.tsv', table(summary))
  for (const f of [
    'arm.mjs',
    'pair.mjs',
    'collect.mjs',
    'prepare.mjs',
    'restore.mjs',
    'report.mjs',
    'compatibility.mjs',
    'crosscheck.py',
    'C1.patch',
    'C2.patch',
    'builds.json',
  ])
    files[f] = hash(join(here, f))
  save(
    'evidence.json',
    JSON.stringify({ image: reference[0], continued: reference[1], files }, null, 2) + '\n',
  )
  assert.equal(pairRows.length, 124)
}
