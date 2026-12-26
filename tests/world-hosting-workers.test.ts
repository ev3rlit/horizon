import assert from 'node:assert/strict'
import test from 'node:test'
import { compileDomain } from '../packages/engine/src/domains'
import { replica } from '../packages/engine/src/network'
import type { Result } from '../packages/engine/src/result'
import type { CommandRequest } from '../packages/engine/src/hosting/commands'
import type { PlayIdentity } from '../packages/engine/src/hosting/server-room'
import { roomWorkers, type WorkerRoom, type WorkerLimits } from '../packages/engine/src/hosting/workers'
import { cash, stock, items, trading } from './network-counter'
import { take } from './world-hosting/h2-fixed'

const program = new URL('./world-hosting/worker-game.ts', import.meta.url)
const assignment = (roomId: string) =>
  ({ roomId, type: 'store', recovery: 'volatile', mode: 'create' }) as const
const workers = (size = 1, limits: WorkerLimits = {}, nowUs = () => 0) =>
  roomWorkers({ program, size, limits, nowUs })
const buy = (person: PlayIdentity, sequence: number, value: number): CommandRequest => ({
  ...person,
  version: 2,
  kind: 'submit',
  sequence,
  id: 'buy',
  value,
})
const lookup = (person: PlayIdentity, request: CommandRequest) =>
  ({ ...person, version: 2, kind: 'lookup', request }) as const
const tick = (seq: number, atUs: number) => ({ kind: 'tick', seq, atUs })
const seat = 'customer'
const inspect = async (room: WorkerRoom) =>
  take(await room.control({ kind: 'inspect' })) as {
    thread: number
    steps: number
    outputs: number[]
    through: number
  }
function refused(r: Result<unknown>, code = 'capacity') {
  assert.ok(!r.ok)
  assert.equal(r.error.code, 'hosting.' + code)
}
function direct(first: number) {
  const d = compileDomain(trading).create({ seed: 71 })
  try {
    const states: number[][] = [],
      outputs: number[] = []
    for (let seq = 1; seq <= 2; seq++) {
      const amount = seq === 1 ? first : d.run.read(cash) >= 12 ? 2 : 1
      const at = seq === 1 ? 0 : 8333
      d.run.advanceToTick(at)
      const receipt = take(d.act('buy', amount))
      outputs.push(...receipt.outputs.map((o) => Number(o.value)))
      d.run.advanceToTick(seq === 1 ? 8333 : 16667)
      states.push([stock, cash, items].map((f) => d.run.read(f)))
    }
    return { states, outputs }
  } finally {
    d.run.dispose()
  }
}
async function play(room: WorkerRoom, first: number) {
  const person = take(await room.join(seat, 'Ada'))
  const client = replica('Ada')
  const states = []
  for (const [i, end] of [8333, 16667].entries()) {
    const amount = i === 0 ? first : client.read(cash)! >= 12 ? 2 : 1
    const q = buy(person, i + 1, amount)
    const receipt = take(await room.exchange(seat, q))
    assert.equal(receipt.kind, 'accepted')
    take(await room.control(tick(i + 1, end)))
    const verdict = take(await room.exchange(seat, lookup(person, q)))
    assert.ok(verdict.kind === 'final' && verdict.status === 'applied')
    take(await room.control({ kind: 'ack', through: i + 1 }))
    const frame = take(await room.poll(seat, 'Ada'))
    take(client.accept(frame.packet))
    states.push([stock, cash, items].map((f) => client.read(f)))
  }
  const { thread, steps, outputs } = await inspect(room)
  assert.ok(thread > 0)
  assert.equal(steps, 2)
  return { states, outputs }
}

test('H5-A · persistent rooms adapt to a changed observation with reverse completion and no duplicate owner', async () => {
  const pool = workers(2, { roomsPerWorker: 1 })
  try {
    const opening = pool.open(assignment('North'))
    refused(await pool.open(assignment('North')), 'owner')
    const [a, b] = await Promise.all([opening, pool.open(assignment('South'))]).then((results) =>
      results.map(take),
    )
    assert.notEqual((await inspect(a)).thread, (await inspect(b)).thread)
    refused(await pool.open(assignment('Overflow')))
    const earlier = await play(b, 3)
    const later = await play(a, 1)
    assert.deepEqual(earlier, direct(3))
    assert.deepEqual(later, direct(1))
    assert.deepEqual(
      [earlier.outputs, later.outputs],
      [
        [3, 1],
        [1, 2],
      ],
    )
    assert.equal(pool.inspect().rooms, 2)
  } finally {
    await pool.close()
  }
})

test('H5-B · reservations, unacknowledged effects and slow peers each reject the next request, leaving lookup and release available', async () => {
  const pool = workers(1, { pending: 1, outputs: 1, requestsPerSeat: 1, requestsPerRoom: 2 })
  try {
    const a = take(await pool.open(assignment('North')))
    const b = take(await pool.open(assignment('South')))
    const p = take(await a.join(seat, 'Ada')),
      first = buy(p, 1, 2),
      second = buy(p, 2, 1)
    const admitted = take(await a.exchange(seat, first))
    assert.equal(admitted.kind, 'accepted')
    refused(await a.exchange(seat, second))
    assert.deepEqual(take(await a.exchange(seat, lookup(p, first))), admitted)
    take(await a.control(tick(1, 8333)))
    refused(await a.exchange(seat, second))
    const answer = take(await a.exchange(seat, lookup(p, first)))
    assert.ok(answer.kind === 'final' && answer.status === 'applied')
    assert.deepEqual((await inspect(a)).outputs, [2])
    assert.equal(take(await a.control({ kind: 'ack', through: 1 })), 1)
    const paused = a.control({ kind: 'hold', ms: 20 })
    const poll = a.poll(seat, 'Ada')
    refused(await a.poll(seat, 'Ada'))
    const reserved = a.exchange(seat, lookup(p, first))
    assert.deepEqual(await play(b, 2), direct(2))
    take(await paused)
    take(await poll)
    assert.deepEqual(take(await reserved), answer)
    take(await a.exchange(seat, second))
    take(await a.control(tick(2, 16667)))
    assert.deepEqual((await inspect(a)).outputs, [2, 1])
    assert.equal(pool.inspect().refused, 3)
    assert.ok(pool.inspect().peak >= 3)
    take(await a.close())
    assert.equal(pool.inspect().rooms, 1)
  } finally {
    await pool.close()
  }
})

test('H5-B · carry the time budget and stamp commands at ingress despite queued work', async () => {
  let now = 0
  const pool = workers(1, { maxSteps: 1, bytesPerSeat: 1024 }, () => now)
  try {
    const a = take(await pool.open(assignment('North')))
    const person = take(await a.join(seat, 'Ada'))
    const order = buy(person, 1, 1)
    refused(await a.exchange(seat, { ...order, id: 'z'.repeat(2048) }))
    now = 8332
    const busy = a.control({ kind: 'hold', ms: 20 })
    const accepted = a.exchange(seat, order)
    // Mutation after dispatch must not change the original or its ingress time.
    Object.assign(order, { value: 3 })
    now = 25000
    const frame = tick(1, now)
    const funded = a.control(frame)
    assert.equal(take(await busy), 8332)
    const r = take(await accepted)
    assert.ok(r.kind === 'accepted' && r.step === 1)
    const first = take(await funded)
    assert.deepEqual(take(await a.control(frame)), first)
    assert.equal((await inspect(a)).steps, 1)
    for (const n of [2, 3, 3]) {
      take(await a.control({ kind: 'drain' }))
      const s = await inspect(a)
      assert.deepEqual([s.steps, s.outputs], [n, [1]])
    }
  } finally {
    await pool.close()
  }
})

test('H5-C · terminating one worker invalidates old results before replacement, including in-flight operations', async () => {
  const pool = workers(2)
  try {
    const a = take(await pool.open(assignment('North')))
    const b = take(await pool.open(assignment('South')))
    const old = await inspect(a)
    const slow = a.control({ kind: 'hold', ms: 60000 })
    const waiting = a.control(tick(1, 100000))
    const stopped = pool.terminate(a.address.worker)
    assert.equal(pool.current(a.address), false)
    const premature = pool.open(assignment('North'))
    refused(await premature, 'owner')
    refused(await slow, 'unknown')
    refused(await waiting, 'stale')
    assert.deepEqual(await play(b, 1), direct(1))
    await stopped
    refused(await pool.open({ ...assignment('North'), mode: 'resume' }), 'unsupported')
    const next = take(await pool.open(assignment('North')))
    assert.notEqual(next.address.ownerTerm, a.address.ownerTerm)
    assert.notEqual(next.address.generation, a.address.generation)
    assert.equal(take(await next.control({ kind: 'late', address: a.address, request: 2 })), 'current')
    assert.equal(pool.inspect().stale, 1)
    assert.notEqual((await inspect(next)).thread, old.thread)
    refused(await a.control(tick(1, 100000)), 'stale')
    // Simulate a delayed downstream delivery after the route has changed.
    const published = []
    for (const message of [
      { address: a.address, result: old },
      { address: next.address, result: await inspect(next) },
    ]) {
      if (pool.current(message.address)) published.push(message.result.thread)
    }
    assert.deepEqual(published, [(await inspect(next)).thread])
    assert.equal((await inspect(next)).steps, 0)
  } finally {
    await pool.close()
  }
})

test('H5-C · a failed deployment cannot retain a route or strand concurrent shutdown', async () => {
  const a = workers()
  const failure = a.open({ ...assignment('Closed'), type: 'missing' })
  const closing = a.close()
  refused(await failure, 'unsupported')
  await closing
  assert.equal(a.inspect().outstanding, 0)
  const b = workers()
  try {
    const room = take(await b.open(assignment('Closed')))
    let called = false
    const accessor = Object.defineProperty({}, 'kind', {
      get() {
        called = true
        return 'lookup'
      },
    })
    refused(await room.exchange(seat, accessor as CommandRequest), 'invalid')
    assert.equal(called, false)
    refused(await room.exchange(seat, null as unknown as CommandRequest), 'invalid')
    assert.equal((await inspect(room)).steps, 0)
    refused(await room.control({ kind: 'exit' }), 'unknown')
    assert.equal(b.current(room.address), false)
    await b.terminate(room.address.worker)
    take(await b.open(assignment('Closed')))
  } finally {
    await b.close()
  }
})

test('H5-B · a lagging worker drains accepted work before releasing its saturated room', async () => {
  const pool = workers(1, { requestsPerRoom: 1, maxLagMs: 0.001 })
  try {
    const room = take(await pool.open(assignment('North')))
    const first = room.control({ kind: 'hold', ms: 20 })
    const second = room.control(tick(1, 8333))
    refused(await room.control(tick(2, 16667)))
    refused(await pool.open(assignment('South')))
    const closing = room.close()
    refused(await pool.open(assignment('North')), 'owner')
    take(await first)
    take(await second)
    take(await closing)
    take(await pool.open(assignment('South')))
  } finally {
    await pool.close()
  }
})

test('H5-D · repeated allocation and release drain pending operations and return all leases', async () => {
  const pool = workers(1)
  try {
    for (let i = 0; i < 12; i++) {
      const room = take(await pool.open(assignment('North')))
      const op = room.control(tick(1, 8333))
      const closing = room.close()
      take(await op)
      take(await closing)
      take(await room.close())
      refused(await room.control({ kind: 'inspect' }), 'stale')
      assert.deepEqual([pool.inspect().rooms, pool.inspect().outstanding], [0, 0])
    }
    assert.ok(pool.inspect().sentBytes > 0 && pool.inspect().receivedBytes > 0)
  } finally {
    await pool.close()
  }
  await pool.close()
  assert.deepEqual([pool.inspect().workers, pool.inspect().rooms, pool.inspect().outstanding], [0, 0, 0])
  refused(await pool.open(assignment('North')), 'closed')
})
