// node --import tsx tests/operation-bench.mjs [--rows 20000] [--batch 1] [--legacy] [--threshold 90] [--skew]
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { rows as r } from '../packages/engine/src/composition/index.js'
import { createSource } from '../packages/engine/src/composition/change-set.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
} from '../packages/engine/src/operation/index.js'
import { diagnostics } from '../packages/engine/src/operation/optimizer.js'
import { fleetData, fleetSummary } from './support/operation-benchmark.js'
import { value } from './support/operation.js'

const { values } = parseArgs({
  options: {
    rows: { type: 'string', default: '20000' },
    batch: { type: 'string' },
    samples: { type: 'string', default: '60' },
    warmup: { type: 'string', default: '20' },
    legacy: { type: 'boolean', default: false },
    threshold: { type: 'string', default: '0' },
    skew: { type: 'boolean', default: false },
  },
})
const size = Number(values.rows)
const batch = Number(values.batch ?? Math.min(1, size))
const samples = Number(values.samples)
const warmup = Number(values.warmup)
for (const n of [size, batch, samples, warmup]) assert.ok(Number.isSafeInteger(n) && n >= 0)
assert.ok(batch <= size && samples > 0)
const threshold = Number(values.threshold)
assert.ok(Number.isFinite(threshold))
const seed = 73
const data = fleetData(size, seed, values.legacy)
if (values.skew) for (const row of data) if (row.id % 10 !== 0) row.lane = 0
const initial = fleetSummary(data, threshold)
if (size === 20_000 && !values.skew && threshold === 0) {
  assert.deepEqual([initial.groups.length, initial.rejected], values.legacy ? [8, 0] : [16, 187])
}

const schemas = { fleet: z.array(z.object({ id: z.number(), lane: z.number(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const lane = field('lane'),
  hp = field('hp')
const living = c.map(c.filter(fleet, compare.above(hp, threshold)), fields({ lane, hp }))
const measures = { ships: c.count, hp: (group) => c.sum(group, hp) }
const byLane = c.groupBy(living, { lane }, measures)
const link = () => value(compile(byLane, { inputs: schemas }))
const plan = link()
const plain = value(
  compile(byLane, {
    inputs: schemas,
    optimize: { fuse: false, fold: false, share: false },
    [diagnostics]: { project: false, combine: false },
  }),
)
const query = r.compileQuery({
  value: JSON.parse(JSON.stringify(plan.document.value).replaceAll('input.fleet', 'input')),
})

const times = new Map()
function time(name, run, record = true) {
  const start = performance.now()
  const result = run()
  const elapsed = performance.now() - start
  if (record) {
    if (!times.has(name)) times.set(name, [])
    times.get(name).push(elapsed)
  }
  return result
}
function summarize(values) {
  values.sort((a, b) => a - b)
  const quantile = (p) => Number(values[Math.ceil(values.length * p) - 1].toPrecision(4))
  return { count: values.length, median: quantile(0.5), p95: quantile(0.95) }
}

const { source, prepare } = time('create table', () => createSource(data, 'id'))
const live = time('open and build index', () => value(plan.open({ inputs: { fleet: source } })))
const snapshot = time('open snapshot', () => value(plan.open({ inputs: { fleet: data } })))
const slow = value(plain.open({ inputs: { fleet: data } }))
assert.equal(live.mode.kind, 'incremental')
assert.deepEqual(query.read(data), initial.groups)
for (const session of [live, snapshot, slow]) assert.deepEqual(session.read(), initial.groups)
const candidates = [
  ['existing query', () => query.read(data)],
  ['operation, full', () => value(snapshot.refresh())],
  ['operation, full, no optimization', () => value(slow.refresh())],
]
for (let i = 0; i < warmup + samples; i++) {
  time('compile', () => link(), i >= warmup)
  for (let j = 0; j < candidates.length; j++) {
    const [name, run] = candidates[(i + j) % candidates.length]
    assert.deepEqual(time(name, run, i >= warmup), initial.groups)
  }
}

// Measure disjoint intervals. Subscriber delivery includes reading the new result.
let changed = 0,
  expectedChanges = 0,
  notifications = 0
source.subscribe((set) => {
  changed += set.changes.length
})
live.subscribe(() => {
  notifications++
})
const edits = batch === 1 ? samples * 10 : samples
const mirror = data.slice()
for (let i = 0; i < warmup + edits; i++) {
  const record = i >= warmup
  if (i === warmup) changed = notifications = 0
  const patches = Array.from({ length: batch }, (_, j) => {
    const id = (i * batch + j) % size
    const hp = ((i + j) * 7) % 100
    if (record && mirror[id].hp !== hp) expectedChanges++
    mirror[id] = { ...mirror[id], hp }
    return { id, patch: { hp } }
  })
  const pending = time('prepare', () => prepare(patches), record)
  time('install', pending.install, record)
  time('notify', pending.notify, record)
  time('read', live.read, record)
}
assert.equal(changed, expectedChanges)
const final = fleetSummary(mirror, threshold).groups
assert.deepEqual(live.read(), final)
assert.deepEqual(query.read(mirror), final)
assert.deepEqual(value(execute(plain, { inputs: { fleet: mirror } })), final)
time('dispose live', live.dispose)
source.dispose()
snapshot.dispose()
slow.dispose()

console.log(
  JSON.stringify(
    {
      environment: { node: process.version, cpu: cpus()[0].model },
      rows: size,
      groups: initial.groups.length,
      lanes: initial.lanes,
      passed: initial.passed,
      rejected: initial.rejected,
      legacy: values.legacy,
      skew: values.skew,
      threshold,
      seed,
      warmup,
      samples,
      edits: { batch, requested: batch * edits, changed, notifications },
      peakRssKiB: process.resourceUsage().maxRSS,
      milliseconds: Object.fromEntries(Array.from(times, ([name, values]) => [name, summarize(values)])),
    },
    null,
    2,
  ),
)
