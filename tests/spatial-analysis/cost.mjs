import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { nodeCpuPool } from '../../packages/engine/src/cpu/node.ts'
import * as batch from '../../packages/engine/src/observation/analysis/batch.ts'
import { expected, matched, samples, sizes } from './series.mjs'
import { environment, save } from './meter.mjs'

async function run(n) {
  const threads = 1
  const peak = { heapUsed: 0, external: 0, arrayBuffers: 0 }
  function inspect() {
    const current = process.memoryUsage()
    for (const name of Object.keys(peak)) peak[name] = Math.max(peak[name], current[name])
  }
  const pool = nodeCpuPool(threads, new URL('./cpu-worker.ts', import.meta.url))
  const byteLimit = batch.bytes(n, 'worker')
  const processor = batch.prepare({ executor: 'worker', pool, byteLimit })
  const local = batch.prepare({ executor: 'cpu', byteLimit })
  const data = samples(n),
    ref = expected(data)
  let released = 0
  function candidate() {
    return {
      id: 'input',
      revision: 1,
      length: n,
      acquire() {
        return {
          values: data,
          revision: 1,
          check() {},
          release() {
            released++
            inspect()
          },
        }
      },
    }
  }
  async function evaluate(session) {
    const t = performance.now()
    const [response] = await session.run([candidate()])
    const end = performance.now()
    if (!response.result.ok) throw Error(JSON.stringify(response.result.error))
    const value = response.result.value
    assert.deepEqual(value.bins, ref.bins)
    assert.equal(value.count, ref.count)
    assert.equal(data.byteLength, n * 4)
    return {
      ...value,
      communicationAndSchedulingMs: value.roundTripMs ? value.roundTripMs - value.computeMs : 0,
      totalMs: end - t,
    }
  }
  const encode = (x) => new Uint8Array(x.buffer, x.byteOffset, x.byteLength)
  const view = encode(data)
  const changed = data.slice()
  changed[Math.floor(n / 2)] ^= 1
  const diff = expected(changed)
  const tile = 256
  const counts = []
  function update(src, block) {
    counts[block] = batch.binaryCounts(src.subarray(block * tile, (block + 1) * tile))
  }
  function rebuild(src) {
    for (let k = 0; k < Math.ceil(n / tile); k++) update(src, k)
  }
  rebuild(data)
  let swap = false
  const index = Math.floor(n / 2),
    block = Math.floor(index / tile)
  let cached = ref
  function patch() {
    const before = counts[block]
    const t = performance.now()
    update(swap ? data : changed, block)
    const delta = counts[block].bins[1] - before.bins[1]
    cached = { count: cached.count, bins: [cached.bins[0] - delta, cached.bins[1] + delta] }
    const totalMs = performance.now() - t
    assert.deepEqual(cached, swap ? ref : diff)
    swap = !swap
    return { totalMs, cells: Math.min(tile, n - block * tile) }
  }
  const memo = new Map([[1, ref]])
  try {
    inspect()
    const result = await matched({
      cpu: () => evaluate(local),
      repeatCPU: () => evaluate(local),
      worker: () => evaluate(processor),
      prepare() {
        const t = performance.now()
        const candidate = samples(n)
        const totalMs = performance.now() - t
        assert.equal(candidate.length, n)
        return { totalMs, bytes: candidate.byteLength }
      },
      edit: patch,
      cache() {
        const t = performance.now()
        const value = memo.get(1)
        const totalMs = performance.now() - t
        assert.equal(value, ref)
        return { totalMs }
      },
      serialize() {
        const t = performance.now()
        const buffer = Buffer.from(view)
        const encoded = performance.now()
        const restored = new Uint32Array(buffer.buffer, buffer.byteOffset, n).slice()
        const end = performance.now()
        assert.deepEqual(restored, data)
        inspect()
        return {
          totalMs: end - t,
          encodeMs: encoded - t,
          restoreMs: end - encoded,
          bytes: view.byteLength,
        }
      },
    })
    assert.equal(released, 78)
    assert.equal(processor.statistics().retries, 0)
    assert.equal(result.first.worker.executor, 'worker')
    return {
      n,
      threads,
      expected: ref,
      byteLimit,
      worker: processor.statistics(),
      cpu: local.statistics(),
      released,
      memory: {
        maxRssBytes: process.resourceUsage().maxRSS * 1024,
        observedMainIsolateMax: peak,
        retainedFixtureBytes: data.byteLength * 2,
        workerReservedBytes: processor.statistics().peakBytes,
        serializationPeakLiveBytes: 4 * data.byteLength,
      },
      ...result,
    }
  } finally {
    await processor.close()
    await local.close()
    await pool.close()
  }
}
if (process.argv[2] === '--child') {
  console.log(JSON.stringify(await run(Number(process.argv[3]))))
} else {
  const env = environment('node --import tsx tests/spatial-analysis/cost.mjs')
  const trials = sizes.map((n) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), '--child', String(n)],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      ),
    ),
  )
  save({
    id: 'A19',
    backend: 'node',
    environment: env,
    checks: {
      pool: 'one dedicated CPU worker per child process',
      units: 'bytes and ms',
      policy: 'explicit worker, no automatic acceleration',
      method:
        'u32 fixed histogram, three end-to-end lanes. Cache lookup, single 256-cell tile replacement and raw byte roundtrip are separate host controls.',
    },
    trials,
  })
}
