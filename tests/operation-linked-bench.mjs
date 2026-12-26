// node --import tsx tests/operation-linked-bench.mjs
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { z } from 'zod'
import { linkedTables } from '../packages/engine/src/operation/linked-tables.js'
import {
  collection as c,
  compile,
  execute,
  field,
  inputs,
} from '../packages/engine/src/operation/index.js'
import { value } from './support/operation.js'

const schema = {
  fleet: z.array(z.object({ id: z.number(), lane: z.number(), hull: z.number(), hp: z.number() })),
}
const { fleet } = inputs(schema)
const plan = value(
  compile(
    c.groupBy(
      fleet,
      { lane: field('lane') },
      {
        ships: c.count,
        total: (g) => c.sum(g, field('hp')),
      },
    ),
    { inputs: schema },
  ),
)

const size = 10000,
  warmup = 5,
  samples = 20
const left = Array.from({ length: size }, (_, id) => ({ id, lane: id % 7, hull: id % 100 }))
const right = Array.from({ length: 100 }, (_, id) => ({ id, hp: id + 1 }))
const config = { left, right, foreignKey: 'hull', columns: { hp: 'hp' } }
const measurements = new Map()
function measure(name, run, record = true) {
  const start = performance.now()
  const result = run()
  if (record) {
    const elapsed = performance.now() - start
    if (!measurements.has(name)) measurements.set(name, [])
    measurements.get(name).push(elapsed)
  }
  return result
}
const pair = measure('build sources, reverse index and joined rows', () => linkedTables(config))
const live = measure('open grouped index', () => value(plan.open({ inputs: { fleet: pair.joined } })))
assert.equal(live.mode.kind, 'incremental')
const full = () =>
  value(execute(plan, { inputs: { fleet: left.map((r) => ({ ...r, hp: right[r.hull].hp })) } }))
assert.deepEqual(live.read(), full())
for (let i = 0; i < warmup + samples; i++) {
  const record = i >= warmup
  const row = left[i]
  row.lane = (row.lane + 1) % 7
  row.hull = (row.hull + 1) % 100
  let before = live.statistics().scanned
  measure(
    'move one ship and update reverse index',
    () => pair.commit({ left: [{ id: i, patch: { lane: row.lane, hull: row.hull } }] }),
    record,
  )
  assert.equal(live.statistics().scanned - before, 1)
  assert.deepEqual(live.read(), full())
  const hull = right[row.hull]
  hull.hp++
  before = live.statistics().scanned
  measure(
    'update one hull and its dependents',
    () => pair.commit({ right: [{ id: hull.id, patch: { hp: hull.hp } }] }),
    record,
  )
  assert.equal(live.statistics().scanned - before, left.filter((ship) => ship.hull === hull.id).length)
  assert.deepEqual(live.read(), measure('rebuild joined snapshot and aggregate', full, record))
}
measure('dispose', () => pair.dispose())
const milliseconds = Object.fromEntries(
  [...measurements].map(([name, times]) => {
    times.sort((a, b) => a - b)
    const quantile = (p) => Number(times[Math.ceil(times.length * p) - 1].toPrecision(4))
    return [name, { runs: times.length, median: quantile(0.5), p95: quantile(0.95) }]
  }),
)
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      size,
      warmup,
      samples,
      peakRssKiB: process.resourceUsage().maxRSS,
      milliseconds,
    },
    null,
    2,
  ),
)
