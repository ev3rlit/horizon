import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Worker } from 'node:worker_threads'
import { seriesSource } from './fixtures/execution/series.js'
import * as node from '../packages/engine/src/cpu/node.js'
import { platformOf, reuse, fresh } from '../packages/engine/src/cpu/platform.js'
import { createCpuPool, rootOf, type CpuLease } from '../packages/engine/src/cpu/internal.js'
import { responder } from '../packages/engine/src/cpu/endpoint.js'
import { encode, MiB, transmit, type Header } from '../packages/engine/src/cpu/wire.js'

const entry = new URL('./policy-port-worker.ts', import.meta.url)
const empty = { used: 0, retiring: 0, pending: 0, bytes: 0 }

async function series(lease: CpuLease, slot: number) {
  const config = lease.id + slot
  const scope = { id: 'Gauge' + slot, generation: lease.id }
  const source = seriesSource([{ scope, config }])
  const call = (data: unknown) => lease.call(slot, 'execution', data)
  const install = { phase: 'install', placement: 'sessions', slot, width: 2 }
  assert.deepEqual(await call({ ...install, source }), {
    ...install,
    adapter: source.adapter,
    scopes: [scope],
  })
  for (let seq = 1; seq <= 16; seq++) {
    const request = { scope, clock: 'sample', seq, through: seq * 1_000_000, inputs: [], cuts: {} }
    const result = (await call({
      phase: 'advance',
      publication: seq,
      previous: seq - 1,
      items: [{ ordinal: slot, request }],
    })) as {
      publication: number
      rows: { ordinal: number; row: { scope: unknown; outputs: number[] } }[]
    }
    assert.equal(result.publication, seq)
    assert.equal(result.rows.length, 1)
    const { ordinal, row } = result.rows[0]
    assert.equal(ordinal, slot)
    assert.deepEqual(row.scope, scope)
    assert.deepEqual(row.outputs, [6 * (config + seq) + 9])
  }
  const saved = (await call({ phase: 'checkpoint', previous: 16 })) as {
    sessions: { scope: unknown; config: unknown; lastSeq: number }[]
  }
  assert.deepEqual(
    saved.sessions.map(({ scope, config, lastSeq }) => ({ scope, config, lastSeq })),
    [{ scope, config, lastSeq: 16 }],
  )
  const release = { phase: 'release', previous: 16 }
  assert.deepEqual(await call(release), release)
}

test('P2.3 • count physical Node threads through 16 sessions with independent stores and publication histories', async () => {
  for (const allow of [true, false]) {
    const binding = platformOf(node.workers(entry, allow ? reuse() : fresh()))!
    const pool = binding.create(2)
    const root = rootOf(pool)
    const created = new Set<number>()
    let stopped = 0,
      launched = 0,
      reused = 0
    const watch = (worker: Worker) => {
      if (!worker.threadName?.startsWith('everlight-cpu-')) return
      created.add(worker.threadId)
      worker.once('exit', () => {
        stopped++
      })
    }
    process.on('worker', watch)
    try {
      for (let i = 1; i <= 16; i++) {
        const lease = root.claim(2, 500, 'execution', undefined, binding.reuse)
        assert.equal(lease.id, i)
        assert.deepEqual(lease.generations, [i, i])
        await Promise.all([series(lease, 0), series(lease, 1)])
        assert.equal(lease.activeSlots, 2)
        launched += lease.launched
        reused += lease.reused
        await lease.release(true)
        assert.deepEqual(pool.inspect(), empty)
        assert.equal(root.idle, allow ? 2 : 0)
      }
    } finally {
      await pool.close()
      process.off('worker', watch)
    }
    assert.equal(launched, allow ? 2 : 32)
    assert.equal(reused, allow ? 30 : 0)
    assert.equal(created.size, launched)
    assert.equal(stopped, launched)
    assert.equal(root.idle, 0)
    assert.deepEqual(pool.inspect(), empty)
  }
})

const install = { phase: 'install' }
const release = { phase: 'release' }
type Domain = 'execution' | 'world'

function simulation({ width = 1, supports = true, capacity = MiB, refuseStop = false } = {}) {
  const counters = { starts: 0, stops: 0, now: 0 }
  const pool = createCpuPool(
    width,
    capacity,
    (_, receive, fail) => {
      counters.starts++
      const echo = async (data: unknown) => {
        const message = data as { fail?: boolean; hang?: boolean }
        if (message.fail) throw new Error('injected')
        if (message.hang) await new Promise(() => {})
        return data
      }
      const handle = responder({ execution: echo, resident: echo, prediction: echo }, receive, supports)
      return {
        send(data) {
          void handle(data).catch(fail)
        },
        async terminate() {
          counters.stops++
          if (refuseStop) throw new Error('termination unavailable')
        },
      }
    },
    () => counters.now,
  )
  const root = rootOf(pool)
  function claim(domain: Domain = 'execution', reuse = true) {
    return root.claim(width, 0, domain, undefined, reuse)
  }
  async function openClose(domain: Domain = 'execution', reuse = true, clean = true) {
    const lease = claim(domain, reuse)
    const kind = domain === 'execution' ? 'execution' : 'resident'
    await Promise.all(
      lease.slots.map(async (_, slot) => {
        assert.deepEqual(await lease.call(slot, kind, install), install)
        await lease.call(slot, kind, { phase: 'checkpoint' })
        await lease.call(slot, kind, { phase: 'finish' }, { computation: false })
        assert.deepEqual(await lease.call(slot, kind, release), release)
      }),
    )
    assert.equal(lease.activeSlots, 0)
    await lease.release(clean)
    return lease
  }
  return { counters, pool, root, claim, openClose }
}

test('P2.2 • installation copy credits are exclusive to a lease and never double charged', async () => {
  const data = { ...install, contents: 'x'.repeat(512) }
  const cost = 2 * (encode(data).size + encode({ ok: true, value: data }).size)
  const { root, pool } = simulation({ width: 2, capacity: cost + 1 })
  const a = root.claim(1, 0, 'execution', undefined, true, cost)
  assert.equal(pool.inspect().bytes, cost)
  assert.throws(() => root.claim(1, 1, 'execution', undefined, true, 1), /workerCapacity/)
  const b = root.claim(1, 1, 'execution')
  await assert.rejects(b.call(0, 'execution', data), /workerCapacity/)
  assert.deepEqual(await a.call(0, 'execution', data), data)
  assert.equal(pool.inspect().bytes, cost + 1)
  a.installComplete()
  assert.equal(pool.inspect().bytes, 1)
  await a.release()
  await b.release()
  assert.deepEqual(pool.inspect(), empty)
  await pool.close()
})

test('P2.4 • negotiated idle deadlines, old timer, kind transitions and reserved prediction cache', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { counters, root, pool, openClose, claim } = simulation()
  await openClose()
  assert.equal(root.idle, 1)
  counters.now = 29_999
  t.mock.timers.tick(29_999)
  const again = await openClose()
  assert.equal(again.reused, 1)
  t.mock.timers.tick(1)
  assert.equal(root.idle, 1)
  // A suspended browser's timer has not fired even though its deadline passed.
  counters.now += 30_000
  const expired = await openClose()
  assert.equal(expired.reused, 0)
  assert.equal(counters.starts, 2)
  assert.equal(counters.stops, 1)
  assert.equal((await openClose('world')).reused, 0)
  assert.equal((await openClose('execution')).reused, 0)
  assert.equal(counters.stops, 3)
  const cache = {}
  const prediction = root.claim(1, 0, 'world', cache)
  assert.deepEqual(await prediction.call(0, 'prediction', { estimate: true }), { estimate: true })
  await prediction.release()
  assert.equal(root.idle, 0)
  const cached = root.claim(1, 0, 'world', cache)
  assert.equal(root.warm(cached, 0, cache), true)
  await cached.release()
  assert.equal((await openClose()).reused, 0)
  counters.now += 30_000
  t.mock.timers.tick(30_000)
  assert.equal(root.idle, 0)
  assert.equal(pool.inspect().retiring, 1)
  assert.throws(() => claim(), /workerBusy/)
  const closing = pool.close()
  assert.throws(() => claim(), /workerClosed/)
  await closing
  assert.equal(counters.starts, counters.stops)
  assert.deepEqual(pool.inspect(), empty)
})

test('P2.4 • legacy endpoints, omitted release evidence, cancellation and failed partial installation retire all lanes', async () => {
  for (const supports of [false, true]) {
    const { counters, root, pool, openClose, claim } = simulation({ width: 2, supports })
    const binding = platformOf(node.borrow(pool))!
    assert.equal(binding.reuse, false)
    assert.equal(binding.pool, pool)
    await openClose('execution', false)
    await openClose('execution', true, false)
    assert.equal(root.idle, 0)
    await openClose()
    assert.equal(root.idle, supports ? 2 : 0)
    const bad = claim()
    await bad.call(0, 'execution', install)
    await assert.rejects(bad.call(1, 'execution', { ...install, fail: true }))
    await bad.call(0, 'execution', release)
    await bad.release(true)
    assert.equal(root.idle, 0)
    const inflight = claim()
    await inflight.call(0, 'execution', install)
    await inflight.call(1, 'execution', install)
    await inflight.call(0, 'execution', release)
    const abort = new AbortController()
    const cancelled = assert.rejects(
      inflight.call(1, 'execution', { hang: true }, { signal: abort.signal }),
      /cancelled/,
    )
    abort.abort()
    await cancelled
    await inflight.release(true)
    assert.equal(root.idle, 0)
    assert.deepEqual(pool.inspect(), empty)
    await pool.close()
    assert.equal(counters.starts, counters.stops)
  }
})

test('P2.4 • an unconfirmed physical shutdown stays fenced', async () => {
  const { pool, root, openClose, claim } = simulation({ refuseStop: true })
  await assert.rejects(openClose('execution', true, false), /termination unavailable/)
  assert.equal(root.idle, 0)
  assert.equal(pool.inspect().retiring, 1)
  assert.throws(() => claim(), /workerBusy/)
  await assert.rejects(pool.close(), /termination unavailable/)
})

test('P2.5 • stale old packets do not enter the new partial receiver and duplicate work is never run twice', async () => {
  const hello: Header = {
    kind: 'execution',
    version: 1,
    slot: 0,
    leaseId: 5,
    ownerGeneration: 3,
    session: 5,
    request: 3,
    phase: 'hello',
    packet: 0,
    chunkBytes: MiB,
  }
  let replies = 0,
    calls = 0
  const handle = responder(
    { execution: () => ++calls },
    () => {
      replies++
    },
    true,
  )
  const packet = (header: Header, value: unknown) => ({ header, value, size: encode(value).size })
  const next = { ...hello, leaseId: 8, session: 8, ownerGeneration: 4, request: 1 }
  await handle(packet(hello, { reuse: 1 }))
  await assert.rejects(handle(packet(next, { reuse: 1 })), /workerProtocol/)
  await handle(packet({ ...hello, request: 4, phase: 'release' }, release))
  await handle(packet(next, { reuse: 1 }))
  const chunks: unknown[] = []
  const message = { ...install, text: 'x'.repeat(250) }
  const begin = { ...next, request: 2, phase: 'install' as const, chunkBytes: 64 }
  transmit((frame) => chunks.push(frame), begin, message, encode(message))
  await handle(chunks[0])
  await handle(packet({ ...hello, phase: 'run', request: 99 }, null))
  for (const part of chunks.slice(1)) await handle(part)
  assert.equal(calls, 2)
  const work = packet({ ...next, request: 3, phase: 'run' }, null)
  await handle(work)
  await assert.rejects(handle(work), /workerProtocol/)
  for (const extra of [
    { slot: 1 },
    { kind: 'resident' as const },
    { session: 9 },
    { ownerGeneration: 3 },
    { leaseId: 9, session: 9 },
  ])
    await assert.rejects(
      handle(packet({ ...next, phase: 'run', request: 4, ...extra }, null)),
      /workerProtocol/,
    )
  assert.equal(calls, 3)
  assert.equal(replies, 5)
})

test('P2.5 • host distinguishes old replies, inconsistent headers, downgraded negotiation and late exits', async () => {
  for (const fault of ['stale', 'invalid', 'downgrade', 'lateExit']) {
    let starts = 0,
      stops = 0,
      staleExits = 0
    const exits: (() => void)[] = []
    const pool = createCpuPool(1, MiB, (_slot, receive, fail) => {
      starts++
      exits.push(() => fail('old exit'))
      const handle = responder(
        { execution: (packet) => packet },
        (packet) => {
          const frame = packet as { header: Header; value: unknown }
          const { header } = frame
          if (header.leaseId > 1 && header.phase === 'hello') {
            if (fault === 'lateExit') {
              exits[0]()
              staleExits++
            }
            if (fault === 'downgrade') {
              const value = { ok: true, value: { kind: 'execution', version: 1 } }
              receive({ header, value, size: encode(value).size })
              return
            }
            if (fault === 'stale')
              receive({
                ...frame,
                header: { ...header, ownerGeneration: 1, leaseId: 1, session: 1, request: 99 },
              })
            if (fault === 'invalid') receive({ ...frame, header: { ...header, ownerGeneration: 1 } })
          }
          receive(frame)
        },
        true,
      )
      return {
        send(data) {
          void handle(data).catch(fail)
        },
        async terminate() {
          stops++
        },
      }
    })
    const root = rootOf(pool)
    const claim = () => root.claim(1, 0, 'execution', undefined, true)
    const old = claim()
    await old.call(0, 'execution', install)
    await old.call(0, 'execution', release)
    await old.release(fault !== 'lateExit')
    const next = claim()
    assert.deepEqual(old.generations, [1])
    assert.deepEqual(next.generations, [2])
    await old.release(true)
    assert.equal(pool.inspect().used, 1)
    if (fault === 'stale' || fault === 'lateExit') {
      assert.deepEqual(await next.call(0, 'execution', install), install)
      assert.equal(next.reused, fault === 'stale' ? 1 : 0)
      assert.equal(staleExits, fault === 'lateExit' ? 1 : 0)
    } else await assert.rejects(next.call(0, 'execution', install), /workerProtocol/)
    await next.release(true)
    assert.equal(root.idle, 0)
    await pool.close()
    assert.equal(starts, stops)
  }
})

test('P2.4 • placement prefers compatible idle before empty and expired ports, without extending old receipts', async () => {
  const { pool, root, counters } = simulation({ width: 3 })
  const bind = (kind: 'execution' | 'world') => root.claim(1, 0, kind, undefined, true)
  async function dispose(lease: CpuLease, kind: 'execution' | 'resident', delay = 0) {
    await lease.call(0, kind, install)
    await lease.call(0, kind, release)
    counters.now += delay
    await lease.release(true)
  }
  const a = bind('world')
  await dispose(a, 'resident')
  const b = bind('execution')
  assert.deepEqual(b.slots, [1])
  await dispose(b, 'execution')
  const c = bind('execution')
  assert.deepEqual(c.slots, [1])
  const d = bind('execution')
  assert.deepEqual(d.slots, [2])
  await dispose(c, 'execution')
  await dispose(d, 'execution', 30_000)
  assert.equal(counters.stops, 1)
  assert.equal(c.reused, 1)
  const e = bind('execution')
  assert.deepEqual(e.slots, [2])
  await dispose(e, 'execution')
  await pool.close()
  assert.equal(counters.stops, counters.starts)
})

test('a warm probe reserves only a full set of compatible, unexpired ports', async () => {
  const { pool, root, counters, openClose } = simulation({ width: 4 })
  try {
    assert.equal(root.tryReuse(4, 200, 'execution', 30), undefined)
    const first = await openClose()
    assert.equal(first.id, 1)
    assert.equal(root.tryReuse(4, 200, 'world', 30), undefined)
    const one = root.tryReuse(1, 0, 'execution', 0)!
    assert.equal(one.id, 2)
    assert.equal(root.tryReuse(4, 200, 'execution', 30), undefined)
    assert.equal(root.idle, 3)
    assert.equal(pool.inspect().bytes, 0)
    counters.now = 29_999
    const three = root.tryReuse(3, 200, 'execution', 30)!
    assert.equal(three.id, 3)
    assert.deepEqual(three.generations, [2, 2, 2])
    assert.equal(pool.inspect().bytes, 230)
    await Promise.all([one.release(), three.release()])
    await openClose()
    counters.now += 30_000
    assert.equal(root.tryReuse(4, 200, 'execution', 30), undefined)
    assert.equal(root.idle, 4)
    assert.deepEqual(pool.inspect(), empty)
    assert.equal(counters.starts, 8)
  } finally {
    await pool.close()
    assert.equal(counters.starts, counters.stops)
  }
})
