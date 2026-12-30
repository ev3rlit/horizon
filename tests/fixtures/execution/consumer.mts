import { strict as assert } from 'node:assert'
import { isMainThread } from 'node:worker_threads'
import { createExecutionHost, executionWorker } from 'everlight-engine/execution'
import { nodeCpuPool, serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import type { Result } from 'everlight-engine/result'
import { seriesAdapter, seriesSource } from './series.js'

function take<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}
const adapter = seriesAdapter()
if (isMainThread) {
  const pool = nodeCpuPool(2, new URL(import.meta.url))
  try {
    const host = take(createExecutionHost([adapter]))
    const scope = { id: 'normal', generation: 1 }
    const source = seriesSource([{ scope, config: 2 }], adapter)
    const request = { scope, seq: 1, clock: 'sample', through: 1_000_000, inputs: [], cuts: {} }
    for (const options of [
      { mode: 'serial' },
      { mode: 'parallel', pool, placement: 'sessions', workers: 1 },
      { mode: 'parallel', pool, placement: 'prepare', workers: 2 },
    ] as const) {
      const batch = take(await host.openExecutionBatch(source, options))
      try {
        const value = take(await batch.advance([request]))
        assert.deepEqual(value.rows[0].outputs, [27])
        assert.equal(take(await batch.checkpoint()).sessions[0].lastSeq, 1)
      } finally {
        await batch.close()
      }
    }
    assert.deepEqual(pool.inspect(), { used: 0, pending: 0, retiring: 0, bytes: 0 })
  } finally {
    await pool.close()
  }
} else {
  serveNodeCpuWorker({ execution: executionWorker([adapter]) })
}
