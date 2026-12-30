import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createExecutionHost,
  executionBatchSnapshotSchema,
  executionWorker,
  type ExecutionAdapter,
} from 'everlight-engine/execution'
import type { Result } from 'everlight-engine/result'
import { responder } from '../../packages/engine/src/cpu/endpoint.js'
import { createCpuPool } from '../../packages/engine/src/cpu/internal.js'
import { seriesAdapter, seriesSource } from '../fixtures/execution/series.js'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

const source = (generation: number) =>
  seriesSource(['stop', 'normal'].map((id) => ({ scope: { id, generation }, config: 1 })))
const requests = (generation: number) =>
  source(generation).sessions.map(({ scope }) => ({
    scope,
    clock: 'sample',
    seq: 1,
    through: 1_000_000,
    inputs: [],
    cuts: {},
  }))

test('X4 · only a committed prefix can stop a closed owner and an untouched sibling can resume', async (t) => {
  const host = take(createExecutionHost([seriesAdapter()]))
  const batch = take(await host.openExecutionBatch(source(1), { mode: 'serial' }))
  t.after(() => batch.close())
  const fresh = take(await batch.checkpoint())
  for (const change of ['stop', 'source']) {
    const resume = executionBatchSnapshotSchema.parse(fresh)
    const { state, scope } = resume.sessions[0].snapshot
    if (change === 'stop') state.stopped = true
    else state.sources.foreign = { scope, source: ['foreign'] }
    const opened = await host.openExecutionBatch(source(2), { mode: 'serial', resume })
    if (opened.ok) {
      await opened.value.close()
      assert.fail('accepted an impossible ' + change)
    }
    assert.equal(opened.error.code, 'execution.snapshot')
  }
  assert.equal(take(await batch.advance([requests(1)[0]])).rows[0].report.stopped, true)
  const resume = take(await batch.checkpoint())
  const restored = take(await host.openExecutionBatch(source(2), { mode: 'serial', resume }))
  t.after(() => restored.close())
  const next = requests(2)
  assert.equal((await restored.advance([next[0]])).ok, false)
  assert.deepEqual(take(await restored.advance([next[1]])).rows[0].outputs, [21])
})

test('X5 · invalid adapter stop flags cannot commit a partial turn', async (t) => {
  const adapter = seriesAdapter()
  for (const stop of ['false', false]) {
    const host = take(
      createExecutionHost([
        {
          ...adapter,
          prepare(job, result) {
            const answer = adapter.prepare(job, result)
            // Simulate a JavaScript adapter violating the optional literal true contract.
            return { ...answer, stop } as ReturnType<ExecutionAdapter['prepare']>
          },
        },
      ]),
    )
    const batch = take(await host.openExecutionBatch(source(1), { mode: 'serial' }))
    t.after(() => batch.close())
    const { report, outputs } = take(await batch.advance([requests(1)[1]])).rows[0]
    assert.deepEqual(outputs, [])
    assert.equal(report.stopped, false)
    const { receipt, outputs: stamps } = report.notices[0]
    assert.deepEqual(stamps, [])
    assert.equal(receipt.status, 'failed')
    assert.equal(receipt.error.code, 'execution.prepared')
  }
})

test('X6 · an invalid second worker counter cannot escape as a restorable checkpoint', async (t) => {
  const adapters = [seriesAdapter()]
  const host = take(createExecutionHost(adapters))
  const pool = createCpuPool(1, 1024 * 1024, (_, receive) => {
    const handle = executionWorker(adapters)
    const send = responder(
      {
        async execution(input, slot) {
          const reply = await handle(input, slot)
          if ((input as { phase: string }).phase !== 'checkpoint') return reply
          const copy = reply as { sessions: unknown }
          const parsed = executionBatchSnapshotSchema.shape.sessions.parse(copy.sessions)
          parsed[0].snapshot.state.clocks[0].counters[1].due++
          return { ...copy, sessions: parsed }
        },
      },
      (data) => receive(data),
    )
    return { send, terminate: async () => {} }
  })
  t.after(() => pool.close())
  const batch = take(
    await host.openExecutionBatch(source(1), {
      mode: 'parallel',
      placement: 'sessions',
      pool,
      workers: 1,
    }),
  )
  t.after(() => batch.close())
  const saved = await batch.checkpoint()
  if (saved.ok) assert.fail('published a snapshot that cannot be restored')
  assert.equal(saved.error.code, 'execution.workerProtocol')
  assert.equal(batch.execution().state, 'faulted')
  assert.equal(pool.inspect().used, 0)
})
