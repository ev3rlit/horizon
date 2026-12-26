// Compare an operation plan with the query compiler it is built on, and changes
// with full evaluation. Run: node --import tsx tests/operation-bench.mjs [--rows 20000]
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { z } from 'zod'
import { rows as r } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compare,
  compile,
  field,
  fields,
  inputs,
} from '../packages/engine/src/operation/index.js'

const at = process.argv.indexOf('--rows')
const size = at < 0 ? 20_000 : Number(process.argv[at + 1])
const seed = 73,
  warmup = 20,
  samples = 60
let state = seed
const random = () => (state = Math.imul(state, 1664525) + 1013904223) >>> 0
const data = Array.from({ length: size }, (_, id) => ({ id, lane: random() % 16, hp: random() % 100 }))

const schemas = { fleet: z.array(z.object({ id: z.number(), lane: z.number(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const lane = field('lane'),
  hp = field('hp')
const living = c.map(c.filter(fleet, compare.above(hp, 0)), fields({ lane, hp }))
const measures = { ships: c.count, hp: (group) => c.sum(group, hp) }
const byLane = c.groupBy(living, { lane }, measures)
const take = (result) => {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
function measure(run, count = samples) {
  for (let i = 0; i < warmup; i++) run(i)
  const times = Array.from({ length: count }, (_, i) => {
    const start = performance.now()
    run(warmup + i)
    return performance.now() - start
  }).sort((a, b) => a - b)
  const round = (n) => Number(n.toPrecision(3))
  return { median: round(times[count >> 1]), p95: round(times[Math.floor(count * 0.95)]) }
}

const link = (optimize) => take(compile(byLane, { inputs: schemas, optimize }))
const plan = link()
const plain = link({ fuse: false, fold: false, share: false })
const query = r.compileQuery({
  value: JSON.parse(JSON.stringify(plan.document.value).replaceAll('input.fleet', 'input')),
})
const table = r.track(data)
const live = take(plan.open({ inputs: { fleet: table } }))
const snapshot = take(plan.open({ inputs: { fleet: data } }))
const slow = take(plain.open({ inputs: { fleet: data } }))
assert.equal(live.mode.kind, 'incremental')
for (const session of [live, snapshot, slow]) assert.deepEqual(session.read(), query.read(data))
const edit = (i) => table.commit([{ id: i % size, patch: { hp: (i * 7) % 100 } }])

const milliseconds = {
  compile: measure(() => link()),
  'existing query': measure(() => query.read(data)),
  'operation, full': measure(() => take(snapshot.refresh())),
  'operation, full, no optimization': measure(() => take(slow.refresh())),
  'operation, one changed row': measure(edit, 600),
}
const edited = Array.from({ length: size }, (_, id) => table.get(id))
assert.deepEqual(live.read(), query.read(edited))
const dispose = performance.now()
live.dispose()
console.log(
  JSON.stringify(
    {
      environment: { node: process.version, cpu: cpus()[0].model },
      rows: size,
      groups: 16,
      seed,
      warmup,
      samples,
      milliseconds: { ...milliseconds, dispose: Number((performance.now() - dispose).toPrecision(3)) },
    },
    null,
    2,
  ),
)
