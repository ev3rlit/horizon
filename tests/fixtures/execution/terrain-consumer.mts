import assert from 'node:assert/strict'
import { isMainThread } from 'node:worker_threads'
import { terrainAdapter, terrainExecution } from '@everlight/rendering/execution'
import { nodeCpuPool, serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import {
  createExecutionHost,
  executionWorker,
  executionBatchSchema,
  executionBatchRequestSchema,
  executionBatchSnapshotSchema,
} from 'everlight-engine/execution'
import type { Result } from 'everlight-engine/result'

function take<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

if (isMainThread) {
  const host = take(createExecutionHost([terrainAdapter]))
  const scope = { id: 'survey', generation: 1 }
  const source = terrainExecution([{ scope, config: { id: 1, n: 8 } }])
  const requests = [{ scope, clock: 'author', through: 1_000_000, seq: 1, inputs: [], cuts: {} }]
  executionBatchSchema.parse(source)
  executionBatchRequestSchema.parse(requests)
  const pool = nodeCpuPool(2, new URL(import.meta.url))
  try {
    for (const options of [
      { mode: 'serial' },
      { mode: 'parallel', pool, placement: 'sessions', workers: 1 },
      { mode: 'parallel', pool, placement: 'prepare', workers: 2 },
    ] as const) {
      const batch = take(await host.openExecutionBatch(source, options))
      try {
        const { rows } = take(await batch.advance(requests))
        assert.deepEqual(rows[0].outputs, [[-0.6133840438451443, -5.126111879944801, 5.776365591213107]])
        const saved = executionBatchSnapshotSchema.parse(take(await batch.checkpoint()))
        assert.equal(saved.sessions[0].lastSeq, 1)
      } finally {
        await batch.close()
      }
    }
    assert.deepEqual(pool.inspect(), { used: 0, pending: 0, retiring: 0, bytes: 0 })
  } finally {
    await pool.close()
  }
} else {
  serveNodeCpuWorker({ execution: executionWorker([terrainAdapter]) })
}
