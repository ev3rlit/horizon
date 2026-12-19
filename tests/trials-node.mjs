import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { manifest } from './trials-fixture.mjs'
import { compileTrials } from '../dist/core/trials/index.js'
import { nodeWorkers } from '../dist/core/trials/node.js'
import { task, timeout } from '../dist/core/tasks.js'
import { seconds } from '../dist/core/composition/index.js'

const plan = compileTrials(manifest)
const stdin = execFileSync(process.execPath, ['--input-type=module'], {
  input: `
    import { compileTrials } from 'everlight-engine/trials'
    import { nodeWorkers } from 'everlight-engine/trials/node'
    import { manifest } from './tests/trials-fixture.mjs'
    const res = await compileTrials(manifest).dispatch(nodeWorkers(2))
    console.log(JSON.stringify(res))
  `,
  encoding: 'utf8',
})
assert.deepEqual(JSON.parse(stdin), plan.run())
const workers = []
const active = new Set()
let peak = 0
function observe(worker) {
  workers.push(worker)
  active.add(worker)
  peak = Math.max(peak, active.size)
  worker.once('exit', () => active.delete(worker))
}
process.on('worker', observe)
try {
  const expected = plan.run()
  assert.ok(expected.ok)
  const meter = expected.value[7].result.value
  assert.deepEqual(
    meter.ticks,
    Array.from({ length: 61 }, (_, i) => Math.round((i * 1e6) / 60)),
  )
  assert.deepEqual(
    meter.values['Port.pulses'],
    Array.from({ length: 61 }, (_, i) => i),
  )
  assert.ok(expected.value[0].result.value.ticks.includes(142857))
  assert.equal(expected.value[8].result.error.code, 'trial.captureLimit')
  assert.equal(expected.value[8].result.error.path[1], 8)
  const pool = nodeWorkers(4)
  for (const width of [1, 2, 4]) {
    const count = workers.length
    const actual = await plan.dispatch(width === 4 ? pool : nodeWorkers(width))
    assert.deepEqual(actual, expected)
    assert.equal(workers.length - count, width)
    assert.equal(active.size, 0)
  }
  const stop = new AbortController()
  const next = once(process, 'worker')
  const cancelling = plan.dispatch(pool, { signal: stop.signal })
  const [running] = await next
  await once(running, 'online')
  stop.abort()
  assert.equal((await cancelling).error.code, 'task.cancelled')
  assert.equal(active.size, 0)
  const timed = await plan.dispatch(pool, { task: task('clock', timeout(seconds(0.001))) })
  assert.equal(timed.error.code, 'task.timeout')
  assert.equal(active.size, 0)
  const kill = once(process, 'worker')
  const interrupted = plan.dispatch(pool)
  const [lost] = await kill
  await lost.terminate()
  const broken = await interrupted
  assert.equal(broken.error.code, 'trial.worker')
  assert.equal(broken.error.context.slot, 0)
  assert.equal(active.size, 0)
  assert.deepEqual(await plan.dispatch(pool), expected)
  assert.equal(peak, 4)
  assert.equal(active.size, 0)
  assert.ok(workers.every((w) => w.threadId === -1))
  console.log(
    JSON.stringify({
      runs: manifest.runs.length,
      workers: workers.length,
      peak,
      active: active.size,
      cancel: true,
      timeout: true,
      lost: broken.error,
    }),
  )
} finally {
  process.off('worker', observe)
  await Promise.all([...active].map((w) => w.terminate()))
}

// Two individually valid partitions already exceed the publication budget.
// The third worker receives cancellation without waiting for a late reply.
const crowded = compileTrials({
  ...manifest,
  signals: [manifest.signals[0]],
  runs: Array.from({ length: 27 }, (_, i) => ({
    kind: 'trial',
    id: 'grid' + i,
    recording: { through: 0.08, step: 0.000001 },
  })),
})
const overflow = crowded.run()
assert.equal(overflow.error.code, 'trial.reportLimit')
let cancelled = false
const parallelOverflow = await crowded.dispatch({
  size: 3,
  async run(part, ctx, slot) {
    if (slot < 2) return compileTrials(part).run()
    await new Promise((resolve) => setImmediate(resolve))
    cancelled = ctx.signal.aborted
    throw Error('late result')
  },
})
await new Promise((resolve) => setImmediate(resolve))
assert.deepEqual(parallelOverflow, overflow)
assert.ok(cancelled)
console.log('PASS early publication limit across 2 complete partitions and 1 late worker')
