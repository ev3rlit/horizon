// Preregistered follow-up to 04. The historical decisions and raw pairs are read-only.
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { sha, matrix } from '../verify.mjs'
import { campaigns, retained } from '../campaign.mjs'
import { order } from '../conditions.mjs'

export const here = import.meta.dirname,
  archive = resolve(here, '..'),
  root = resolve(archive, '../../../..')
export const work = join(root, 'dist/multicore-04/followup')
export const read = (file) => JSON.parse(readFileSync(file))
export const hash = (path) => sha(readFileSync(path))
export const plan = read(join(here, 'plan.json'))
export const baseline = read(join(archive, '../03/baseline.json'))
export const build = campaigns[retained]
assert.equal(retained, 'B3')
assert.equal(plan.stage, retained)
assert.deepEqual(plan.order, order)
assert.equal(hash(join(archive, 'tables/observations.sha256')), plan.archive)
assert.equal(hash(join(archive, 'tables/decisions.tsv')), plan.decisions)
assert.equal(hash(join(archive, 'campaigns.json')), plan.builds)
assert.deepEqual(
  [plan.minStable, plan.tolerance, plan.speed, plan.clockUs, plan.clockCount, plan.cap, plan.total],
  [4, 1.05, 1.5, 0.25, 8192, 20, 65],
)
const priorRows = readFileSync(join(archive, 'tables/decisions.tsv'), 'utf8').trim().split('\n').slice(1)
const prior = priorRows
  .map((row) => row.split('\t'))
  .filter((c) => ['miss', 'unresolved'].includes(c[7]))
export const tasks = []
function task(phase, host, id, same) {
  const { family, cfg } = matrix(host).get(id)
  const row = prior.find((c) => c[0] === host && c[1] === id)
  const reason = host === 'web' ? 'resolution' : phase === 'P1' ? 'throughput' : 'p95'
  assert.equal(row[8], reason)
  const used = Number(row[9])
  assert.equal(used, host === 'web' ? 5 : phase === 'P1' ? 15 : 10)
  const name = [phase, host, id].join('_')
  tasks.push({
    name,
    phase,
    host,
    id,
    same,
    cfg,
    family,
    reason,
    used,
    stage: row[6],
    file: join(here, 'data', name + '.json.gz'),
    bundle: (same ? 'aa-' : '') + family + '-' + host,
  })
}
for (const { id, same } of plan.node) task('P0', 'node', id, same)
for (const id of plan.web) task('P0', 'web', id)
task('P1', 'node', plan.profile)
for (const { id } of plan.node) task('P2', 'node', id)
assert.equal(new Set(tasks.map((t) => t.name)).size, 13)
assert.equal(new Set(tasks.map((t) => t.id)).size, prior.length)
assert.equal(tasks.length * order.length, plan.total)
for (const t of tasks) {
  if (t.phase === 'P0' && t.host === 'node') assert.equal(t.same, t.cfg.kind === 'sync' ? 'B' : 'A')
  assert(t.used + tasks.filter((u) => u.id === t.id).length * order.length <= plan.cap)
}
export const calibration = join(here, 'data/clock.json.gz')
export const get = (path) => (existsSync(path) ? JSON.parse(gunzipSync(readFileSync(path))) : undefined)
export const registered = () => Object.fromEntries(tasks.map((t) => [t.id + '@' + t.phase, get(t.file)]))
export const quantile = (xs, p) => xs.slice().sort((a, b) => a - b)[Math.ceil(p * xs.length) - 1]
export function clockResult(c) {
  if (!c?.complete || !c.secure || !c.isolated) return false
  const positive = c.consecutive.filter((x) => x > 0)
  return (
    positive.length > 0 &&
    Math.min(...positive) <= plan.clockUs &&
    quantile(c.empty, 0.95) <= plan.clockUs
  )
}
export function stable(pairs) {
  const ratios = pairs.map(({ A, B }) => quantile(B.elapsed, 0.95) / quantile(A.elapsed, 0.95))
  const within = ratios.filter((v) => v >= 1 / plan.tolerance && v <= plan.tolerance).length
  return { ratios, within, pass: pairs.length === order.length && within >= plan.minStable }
}
export function blocked(t, records, clock) {
  if (t.host === 'web') return clockResult(clock) ? [] : ['clock']
  if (t.phase === 'P0') return []
  const needs = t.phase === 'P1' ? ['worldAuto-10-4-unsupported', 'sync-10-0'] : [t.id]
  return needs.filter((id) => {
    const prior = records[id + '@P0']
    return !prior?.complete || !stable(prior.pairs).pass
  })
}
export function spent(doc) {
  if (!doc) return 0
  const n = doc.pairs.length + Number(Boolean(doc.pending))
  assert(n <= 5)
  return n
}
export function budget(records) {
  const rows = prior.map(([host, id, , , , , stage, status, reason, old]) => {
    const steps = tasks.filter((t) => t.id === id)
    const added = steps.reduce((n, t) => n + spent(records[id + '@' + t.phase]), 0)
    const total = Number(old) + added
    assert(total <= plan.cap && (host !== 'web' || total <= 10))
    return { host, id, stage, status, reason, prior: Number(old), added, total }
  })
  assert(rows.reduce((n, r) => n + r.added, 0) <= plan.total)
  return rows
}
export function knownFiles() {
  const names = new Set([calibration, ...tasks.map((t) => t.file)])
  const base = join(here, 'data')
  if (existsSync(base))
    for (const name of readdirSync(base))
      assert(names.has(join(base, name)), 'unregistered or interrupted receipt ' + name)
}
