// Product baseline. Run from the repository root with node --import tsx.
// Only inspect how current low-level "auto" selects a route. No work is timed.
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { runtime, world, clock, entity, component } from '../../../../packages/engine/src/public.ts'
import { createExecutionHost } from '../../../../packages/engine/src/execution/index.ts'
import { asWorldPool } from '../../../../packages/engine/src/worlds/view.ts'
import { nodeCpuPool } from '../../../../packages/engine/src/cpu/node.ts'
import { seriesAdapter, seriesSource } from '../../../../tests/fixtures/execution/series.ts'

function take(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}

const ids = ['A', 'B']
const plan = runtime.compile(
  runtime.define(
    world.define('Meter', clock.manual(1), entity.define('Gauge', component('n', 0))),
    ids.map((id) => world.instance(id, 'Meter')),
  ),
)
const host = take(createExecutionHost([seriesAdapter()]))
const spec = seriesSource(ids.map((id) => ({ scope: { id, generation: 1 }, config: 1 })))
const root = nodeCpuPool(2, new URL('../../../../tests/fixtures/execution/worker.mjs', import.meta.url))
const view = asWorldPool(root)

async function check(kind, subject, installed) {
  try {
    const { requested, selected, reason } = subject.execution()
    console.log(kind, requested, selected, reason)
    assert.equal(requested, 'auto')
    assert.equal(selected, 'serial')
    assert.equal(reason, installed ? 'unmeasured' : 'no-pool')
  } finally {
    await subject.close()
  }
}

try {
  console.log(process.version, 'available', availableParallelism())
  for (const installed of [false, true]) {
    await check('world', await runtime.runAsync(plan, installed ? { pool: view } : {}), installed)
    const result = await host.openExecutionBatch(spec, installed ? { pool: root } : {})
    await check('execution', take(result), installed)
  }
} finally {
  await view.close()
  await root.close()
  const final = root.inspect()
  console.log(final)
  assert.deepEqual(final, { used: 0, retiring: 0, pending: 0, bytes: 0 })
}
