import assert from 'node:assert/strict'
import { runtime, world, entity, clock, component } from '../../../../packages/engine/src/public.ts'
import { createExecutionHost } from '../../../../packages/engine/src/execution/index.ts'
import { seriesAdapter, seriesSource } from '../../../../tests/fixtures/execution/series.ts'
const ids = ['A', 'B']
const project = runtime.define(
  world.define('Meter', clock.manual(1), entity.define('Gauge', component('n', 0))),
  ids.map((id) => world.instance(id, 'Meter')),
)
const plan = runtime.compile(project)
const sync = runtime.run(plan)
assert.equal(sync instanceof Promise, false)
const worlds = runtime.host(sync).list()
runtime.close(sync)
const live = await runtime.runAsync(plan)
const checkpoint = await live.checkpoint()
await live.close()
function take(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const source = seriesSource(ids.map((id) => ({ scope: { id, generation: 1 }, config: 1 })))
const batch = take(
  await take(createExecutionHost([seriesAdapter()])).openExecutionBatch(source, { mode: 'serial' }),
)
const inputs = source.sessions.map(({ scope }) => ({
  scope,
  seq: 1,
  through: 1000000,
  clock: 'sample',
  inputs: [],
  cuts: {},
}))
const rows = take(await batch.advance(inputs))
const error = await batch.advance(inputs)
assert.equal(error.ok, false)
const save = take(await batch.checkpoint())
await batch.close()
console.log(
  JSON.stringify(
    { project, hash: plan.hash, ir: plan.ir, worlds, checkpoint, source, inputs, rows, error, save },
    null,
    2,
  ),
)
