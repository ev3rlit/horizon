// Compiled with the external series adapter in a clean consumer directory.
// This file must typecheck with only the published SDK and Node declarations.
import assert from 'node:assert/strict'
import { isMainThread } from 'node:worker_threads'
import {
  clock,
  component,
  entity,
  event,
  increment,
  parallel,
  payload,
  runtime,
  world,
  when,
} from 'everlight-engine'
import { game, type CompileOptions } from 'everlight-engine/composition'
import type { CpuPool } from 'everlight-engine/cpu'
import { nodeCpuPool, serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import { webCpuPool, serveWebCpuWorker } from 'everlight-engine/cpu/web'
import type { CpuHandlers } from 'everlight-engine/cpu/worker'
import {
  asWorldPool,
  compileWorlds,
  residentWorker,
  type AsyncWorldRuntime,
  type WorldHandle,
  type WorldPlan,
  type WorldPool,
} from 'everlight-engine/worlds'
import { nodeWorldPool } from 'everlight-engine/worlds/node'
import { webWorldPool } from 'everlight-engine/worlds/web'
import {
  createExecutionHost,
  executionWorker,
  type ExecutionHost,
  type ExecutionBatch,
  type ExecutionBatchSource,
} from 'everlight-engine/execution'
import { worldControlSchema, openWorldRoom, publishWorldControl } from 'everlight-engine/hosting/workers'
import type { Result } from 'everlight-engine/result'
import { seriesAdapter, seriesSource } from '../fixtures/execution/series.js'

function take<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

// These checks must fail against the installed declaration files. No negative
// example is executed, even by a worker importing this module.
export function incompatible(
  session: runtime.AsyncWorldSession,
  plan: WorldPlan,
  live: AsyncWorldRuntime,
  h: WorldHandle,
  host: ExecutionHost,
  source: ExecutionBatchSource,
  pool: CpuPool,
  legacy: WorldPool,
  batch: ExecutionBatch,
) {
  // @ts-expect-error Async world sessions cannot yield a synchronous runtime.
  runtime.host(session)
  // @ts-expect-error There is no shared-memory execution mode.
  plan.createAsync({ mode: 'shared' })
  // @ts-expect-error A query must carry a query.
  session.dispatch({ verb: 'query', operation: world.step(world.ref('A')) })
  // @ts-expect-error Await the observation before reading its steps.
  live.inspect(h).steps
  // @ts-expect-error A world-only pool has no CPU lease.
  host.openExecutionBatch(source, { mode: 'parallel', placement: 'sessions', workers: 2, pool: legacy })
  // @ts-expect-error Auto selection has no speculative placement parameter.
  host.openExecutionBatch(source, { mode: 'auto', placement: 'prepare', pool })
  // @ts-expect-error A pair of producers cannot be prepared by three workers.
  host.openExecutionBatch(source, { mode: 'parallel', placement: 'prepare', workers: 3, pool })
  // @ts-expect-error A function cannot cross the worker boundary as a registration.
  host.openExecutionBatch({ ...source, adapter: () => 1 })
  // @ts-expect-error Tickets stay private.
  batch.complete({ ticket: 1 })
  // @ts-expect-error No results are observable before publication.
  batch.advance([]).value
}

const adapter = seriesAdapter()
const handlers: CpuHandlers = { resident: residentWorker(), execution: executionWorker([adapter]) }
const empty = { used: 0, retiring: 0, pending: 0, bytes: 0 }
const options: CompileOptions = { optimizations: { batchBroadcast: true } }
const item = entity.define(
  'Gauge',
  component('n', 0),
  when(event.received('add'), increment('n', payload())),
)
const definition = world.define('Meter', clock.manual(1), item)
async function declarations() {
  const source = runtime.define(definition, world.instance('A', 'Meter'), world.instance('B', 'Meter'))
  const plan = runtime.compile(source, options)
  const pool = nodeWorldPool(2)
  try {
    const session = await runtime.runAsync(plan, { mode: 'parallel', pool })
    try {
      assert.equal(session.execution().selected, 'resident')
      const a = world.ref('A'),
        b = world.ref('B')
      take(await session.dispatch({ verb: 'execute', operation: event.post(a, 'add', 7) }))
      take(
        await session.dispatch({ verb: 'execute', operation: parallel(world.step(a), world.step(b)) }),
      )
      const inspected = take(await session.dispatch({ verb: 'query', query: world.inspect(a) }))
      assert.equal((inspected as { values: Record<string, number> }).values['Gauge.n'], 7)
      assert.equal(session.execution().owners.length, 2)
      const saved = await session.checkpoint()
      assert.ok(saved.data.byteLength)
    } finally {
      await session.close()
    }
  } finally {
    await pool.close()
  }
}
async function alternate() {
  const plan = compileWorlds(
    { version: 1, definitions: [{ id: 'Meter', clock: { source: 'manual', hz: 1 }, game: game(item) }] },
    options,
  )
  const pool = nodeCpuPool(2, new URL(import.meta.url))
  const view = asWorldPool(pool)
  const host = take(createExecutionHost([adapter]))
  const scope = { id: 'normal', generation: 1 }
  const source = seriesSource([{ scope, config: 2 }], adapter)
  const parallelOptions = { mode: 'parallel', pool, placement: 'prepare', workers: 2 } as const
  try {
    const live = await plan.createAsync({ mode: 'parallel', pool: view })
    try {
      const h = await live.instantiate('Meter', 'A', 71)
      await live.start(h)
      await live.post(h, 'add', 4)
      await live.step(h)
      assert.equal((await live.inspect(h)).values['Gauge.n'], 4)
      assert.equal((await live.advance(1, 'virtual', { maxSteps: 90 })).length, 0)
      assert.ok((await live.checkpoint()).data.length > 0)
      assert.equal(pool.inspect().used, 2)
      const busy = await host.openExecutionBatch(source, parallelOptions)
      assert.ok(!busy.ok)
      assert.equal(busy.error.code, 'execution.workerBusy')
    } finally {
      await live.close()
    }
    assert.deepEqual(pool.inspect(), empty)
    const batch = take(await host.openExecutionBatch(source, parallelOptions))
    try {
      const result = take(
        await batch.advance([
          { scope, seq: 1, clock: 'sample', through: 1_000_000, inputs: [], cuts: {} },
        ]),
      )
      assert.deepEqual(result.rows[0].outputs, [27])
      assert.equal(batch.execution().selected, 'prepare')
    } finally {
      await batch.close()
    }
    assert.deepEqual(pool.inspect(), empty)
  } finally {
    await view.close()
    await pool.close()
  }
}

if (isMainThread) {
  for (const api of [webCpuPool, serveWebCpuWorker, webWorldPool, openWorldRoom, publishWorldControl])
    assert.equal(typeof api, 'function')
  assert.ok(worldControlSchema.safeParse({ kind: 'dispatch', request: { verb: 'observe' } }).success)
  await declarations()
  await alternate()
  console.log(
    'Installed declaration session, low-level world, shared CPU budget and Execution preparation passed',
  )
} else {
  serveNodeCpuWorker(handlers)
}
