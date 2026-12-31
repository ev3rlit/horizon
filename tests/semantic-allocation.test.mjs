// For the counter and forced-GC path: node --expose-gc --test tests/semantic-allocation.test.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { getHeapStatistics } from 'node:v8'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import { allocationDelta, allocationMeter } from '../scripts/semantic-input-allocation.mjs'

function allocate() {
  const objects = Array.from({ length: 4096 }, (_, id) => ({ id }))
  global.gc?.()
  return objects.length
}

if (!isMainThread) {
  allocationMeter()
  parentPort.on('message', () => parentPort.postMessage(allocate()))
  parentPort.postMessage('ready')
} else {
  test('I24 allocation deltas reject missing counters, replacement workers and imprecise totals', () => {
    const sample = (host, value, threadId = 7) => ({ host, workers: [{ threadId, value }] })
    const start = sample(10, 30)
    assert.deepEqual(allocationDelta(start, sample(20, 50)), {
      host: { threadId: 0, before: 10, after: 20, bytes: 10 },
      workers: [{ threadId: 7, before: 30, after: 50, bytes: 20 }],
      allocatedBytes: 30,
    })
    for (const invalid of [
      sample(20, undefined),
      sample(20, 50, 8),
      sample(20, 29),
      sample(9, 50),
      sample(Number.MAX_SAFE_INTEGER, 50),
      { host: 20, workers: [] },
    ])
      assert.throws(() => allocationDelta(start, invalid))
    const duplicate = { host: 20, workers: [...start.workers, ...start.workers] }
    assert.throws(() => allocationDelta(duplicate, duplicate), /distinct workers/)
  })

  if (getHeapStatistics().total_allocated_bytes === undefined) {
    test('I24 exact allocation refuses a runtime without a cumulative V8 counter', () => {
      assert.throws(() => allocationMeter(), /total_allocated_bytes/)
    })
  } else {
    test('I24 actual V8 counters cover the host and two reused CPU workers independently', async () => {
      const meter = allocationMeter()
      const workers = [1, 2].map(() => new Worker(new URL(import.meta.url), { execArgv: [] }))
      try {
        await Promise.all(workers.map((w) => once(w, 'message')))
        const ids = workers.map((w) => w.threadId).sort((a, b) => a - b)
        for (let i = 0; i < 2; i++) {
          const start = await meter.snapshot(2)
          const done = workers.map((w) => once(w, 'message'))
          for (const w of workers) w.postMessage('allocate')
          allocate()
          assert.deepEqual(await Promise.all(done), [[4096], [4096]])
          const result = await meter.finish(start)
          assert.deepEqual(
            result.workers.map((w) => w.threadId),
            ids,
          )
          let total = 0
          for (const { before, after, bytes } of [result.host, ...result.workers]) {
            assert.ok(after > before)
            assert.equal(bytes, after - before)
            total += bytes
          }
          assert.equal(total, result.allocatedBytes)
        }
      } finally {
        await Promise.all(workers.map((w) => w.terminate()))
        meter.close()
      }
    })

    test('I24 no worker sample cannot silently become a host-only byte count', async () => {
      const meter = allocationMeter({ timeoutMs: 20 })
      try {
        await assert.rejects(meter.snapshot(1), /replies missing/)
        const start = await meter.snapshot(0)
        const result = await meter.finish(start)
        assert.equal(result.host.bytes, result.allocatedBytes)
        assert.deepEqual(result.workers, [])
      } finally {
        meter.close()
      }
    })
  }
}
