// Pure post-processing. All times in ms, memory in bytes.
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const here = import.meta.dirname
const path = (name) => join(resolve(process.env.POLICY_BUN_OUT ?? here), name)
const bytes = (name) => readFileSync(path(name))
const json = (name) => JSON.parse(bytes(name))
const sha = (raw) => createHash('sha256').update(raw).digest('hex')
const mode = process.argv[2] ?? 'check'
assert(['write', 'check'].includes(mode))
const config = json('manifest.json'),
  manifest = sha(bytes('manifest.json'))
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const median = (xs) => {
  const sorted = xs.toSorted((a, b) => a - b)
  return (sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2
}
const q = (xs, p) => xs.toSorted((a, b) => a - b)[Math.ceil(xs.length * p) - 1]
const round = (x) => (typeof x === 'number' ? Number(x.toFixed(6)) : x)
const table = (rows) => {
  const fields = Object.keys(rows[0])
  return (
    [fields.join('\t'), ...rows.map((r) => fields.map((k) => round(r[k])).join('\t'))].join('\n') + '\n'
  )
}
function save(name, text) {
  if (mode === 'check') assert.equal(bytes(name).toString(), text, name)
  else writeFileSync(path(name), text, { flag: 'wx' })
}
const arms = [],
  pairs = [],
  groups = [],
  seen = new Map(),
  records = []
function summarize(raw) {
  const { trial, events, life, decisions, final, samples } = raw
  const { key, side, runtime, id, policy, repeat, order } = trial
  const durations = (op) => events.filter((e) => e.op === op).map((e) => e.end - e.start)
  const rounds = durations('round')
  assert.equal(rounds.length, trial.settings.rounds * trial.settings.opens)
  for (const k of ['used', 'retiring', 'pending', 'idle', 'bytes', 'live']) assert.equal(final[k], 0, k)
  assert.equal(life.created, life.ended, key)
  const widths = decisions.map((d) => d.after.actual)
  const reused = sum(decisions.map((d) => d.after.reused))
  assert.equal(sum(widths), life.created + reused)
  assert.equal(life.created, policy === 'S' ? 0 : id === 'E2' ? 9 : id === 'E3' ? 4 : 2)
  const result = raw.audit.map(({ world, batch }) => world ?? batch)
  for (const value of result) assert.equal(value.actual, value.expected)
  if (!seen.has(id)) seen.set(id, result[0].actual)
  for (const value of result) assert.equal(value.actual, seen.get(id), key)
  return {
    key,
    side,
    runtime,
    id,
    policy,
    repeat,
    order,
    wall: raw.finish - raw.start - raw.probeMs,
    processMs: raw.processMs,
    compile: raw.compileMs,
    first: raw.first - raw.start,
    open: sum(durations('open')),
    work: sum(rounds),
    p95: q(rounds, 0.95),
    p99: q(rounds, 0.99),
    shutdown: raw.finish - raw.closeStart,
    created: life.created,
    ended: life.ended,
    reused,
    widths: widths.join(','),
    rssPeak: Math.max(...samples.map((s) => s[1])),
  }
}
for (const row of config.rows) {
  const { key, id, policy, repeat, order } = row
  const ledger = json('ledger/' + key + '.json')
  assert.equal(ledger.manifest, manifest)
  const sides = {}
  for (const side of ['A', 'B']) {
    const file = 'data/' + key + '-' + side + '.json.gz'
    const data = bytes(file)
    records.push(sha(data) + '  ' + file)
    const raw = JSON.parse(gunzipSync(data))
    assert.equal(raw.manifest, manifest)
    assert.deepEqual(raw.trial, { ...row, side, runtime: config.runtime[side] })
    assert(!raw.error, raw.error)
    arms.push((sides[side] = summarize(raw)))
  }
  const { A, B } = sides
  pairs.push({
    key,
    id,
    policy,
    repeat,
    order,
    nodeWall: A.wall,
    bunWall: B.wall,
    speed: A.wall / B.wall,
    nodeP95: A.p95,
    bunP95: B.p95,
    nodeProcess: A.processMs,
    bunProcess: B.processMs,
  })
}
for (const tag of new Set(pairs.map((x) => x.id + '/' + x.policy))) {
  const [id, policy] = tag.split('/')
  const group = pairs.filter((x) => x.id === id && x.policy === policy)
  assert.equal(group.length, 4)
  const med = (field) => median(group.map((x) => x[field]))
  const speeds = group.map((x) => x.speed)
  groups.push({
    id,
    policy,
    pairs: group.length,
    nodeWall: med('nodeWall'),
    bunWall: med('bunWall'),
    speed: med('speed'),
    min: Math.min(...speeds),
    max: Math.max(...speeds),
    bunFaster: speeds.filter((x) => x > 1).length,
    nodeP95: med('nodeP95'),
    bunP95: med('bunP95'),
    nodeProcess: med('nodeProcess'),
    bunProcess: med('bunProcess'),
  })
}
assert.equal(arms.length, 64)
for (const [name, rows] of Object.entries({ groups, pairs, arms })) save(name + '.tsv', table(rows))
save('record.sha256', records.join('\n') + '\n')
console.log(table(groups))
