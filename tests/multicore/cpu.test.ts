import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nodeCpuPool } from '../../packages/engine/src/cpu/node.js'
import { claimCpu, createCpuPool } from '../../packages/engine/src/cpu/internal.js'
import { responder } from '../../packages/engine/src/cpu/endpoint.js'
import { MiB } from '../../packages/engine/src/cpu/wire.js'
import { asWorldPool, claimWorld } from '../../packages/engine/src/worlds/view.js'
import { worldPool } from '../../packages/engine/src/worlds/pool.js'
const entry = new URL('./port.ts', import.meta.url)
const empty = { used: 0, retiring: 0, pending: 0, bytes: 0 }

test('C1 • atomic reservations, exact budget, generation fencing and termination barriers', async () => {
  for (let width = 1; width <= 16; width++) {
    let resume!: () => void
    const drain = new Promise<void>((resolve) => {
      resume = resolve
    })
    const pool = createCpuPool(width, 128 * MiB, (slot, receive) => {
      const handle = responder({ execution: () => slot }, (message) => receive(message))
      return { send: handle, terminate: () => drain }
    })
    assert.throws(() => claimCpu(pool, width, 128 * MiB + 1), /workerCapacity/)
    const full = claimCpu(pool, width, 128 * MiB)
    assert.equal(pool.inspect().bytes, 128 * MiB)
    assert.throws(() => claimCpu(pool, 1), /workerBusy/)
    await full.release()
    const a = claimCpu(pool, width)
    assert.deepEqual(await Promise.all(a.slots.map((i) => a.call(i, 'execution', i))), a.slots)
    const end = a.release()
    assert.equal(pool.inspect().retiring, width)
    assert.throws(() => claimCpu(pool, 1), /workerBusy/)
    resume()
    await end
    const b = claimCpu(pool, width)
    await a.release()
    assert.equal(pool.inspect().used, width)
    await assert.rejects(a.call(0, 'execution', null), /workerClosed/)
    assert.ok(b.generations[0] > 1)
    await b.release()
    await pool.close()
    assert.deepEqual(pool.inspect(), empty)
  }
})
test('C1/C2 • partial failure, physical placement and isolated replacement on real Node ports', async () => {
  const pool = nodeCpuPool(4, entry),
    world = asWorldPool(pool, 2)
  try {
    const a = claimWorld(world),
      b = claimCpu(pool, 2)
    assert.deepEqual(a.slots, [0, 1])
    assert.deepEqual(b.slots, [2, 3])
    assert.throws(() => world.reserve(), /world.workerBusy/)
    assert.throws(() => claimCpu(pool, 1), /execution.workerBusy/)
    const tasks = a.slots.map((slot) => a.call(slot, 'resident', { op: 'fail' }))
    const results = await Promise.allSettled(tasks)
    assert.deepEqual(
      results.map((r) => r.status),
      ['fulfilled', 'rejected'],
    )
    await a.release()
    assert.equal(pool.inspect().used, 2)
    const c = claimWorld(world)
    const previous = c.generations
    await assert.rejects(c.call(0, 'resident', { op: 'exit' }), /workerExit/)
    await c.replace(0)
    assert.deepEqual(c.generations, [previous[0] + 1, previous[1]])
    assert.deepEqual(await c.call(0, 'resident', 1), { data: 1, slot: 0 })
    assert.deepEqual(await b.call(1, 'execution', 2), { data: 2, slot: 3 })
    await world.close()
    assert.equal(pool.inspect().used, 2)
    await b.release()
  } finally {
    await pool.close()
  }
  assert.deepEqual(pool.inspect(), empty)
})
test('C3 • stale prediction release cannot free either the next view or a resident', async () => {
  const pool = nodeCpuPool(2, entry),
    world = asWorldPool(pool)
  const first = world.reserve()
  first()
  const next = world.reserve()
  first()
  assert.throws(() => claimWorld(world), /workerBusy/)
  next()
  const lease = claimWorld(world)
  next()
  assert.throws(() => world.reserve(), /workerBusy/)
  await lease.release()
  await pool.close()
  assert.throws(() => world.reserve(), /workerClosed/)
})
test('C4 • incompatible roots and in-flight close reject without hanging the caller', async () => {
  const legacy = worldPool(1, () => assert.fail())
  assert.throws(() => claimWorld(legacy), /unsupported/)
  await legacy.close()
  for (const width of [0, 17, 1.5]) assert.throws(() => nodeCpuPool(width, entry), /workerSize/)
  assert.throws(() => nodeCpuPool(1, new URL('https://example.org/worker.js')), /cpu.entry/)
  const root = nodeCpuPool(1, entry),
    lease = claimCpu(root, 1)
  await lease.call(0, 'execution', null)
  const waiting = lease.call(0, 'execution', { op: 'hang' })
  assert.equal(root.inspect().pending, 1)
  const refused = assert.rejects(waiting, /workerClosed/)
  await Promise.all([root.close(), root.close(), refused])
  assert.deepEqual(root.inspect(), empty)
})
test('chunked binary transfer preserves sign bits, reserved keys and typed ownership', async () => {
  const pool = nodeCpuPool(1, entry)
  try {
    const lease = claimCpu(pool, 1)
    const bytes = new Float32Array(300000)
    bytes[3] = -0
    bytes[bytes.length - 1] = 27.25
    const data = { bytes, zero: -0, $cpu: 'user value' }
    const answer = (await lease.call(0, 'execution', data, {
      transfer: [bytes.buffer],
      maxChunkBytes: 32768,
    })) as { data: typeof data }
    assert.equal(bytes.byteLength, 0)
    assert.equal(answer.data.bytes[3], -0)
    assert.equal(answer.data.bytes.at(-1), 27.25)
    assert.equal(answer.data.zero, -0)
    assert.equal(answer.data.$cpu, 'user value')
    await assert.rejects(lease.call(0, 'execution', { op: 'hang' }, { timeoutMs: 10 }), /workerTimeout/)
    await lease.release()
  } finally {
    await pool.close()
  }
  assert.deepEqual(pool.inspect(), empty)
})
