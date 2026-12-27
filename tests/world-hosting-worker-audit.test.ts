import assert from 'node:assert/strict'
import test from 'node:test'
import type { CommandRequest } from '../packages/engine/src/hosting/commands'
import type { PlayIdentity } from '../packages/engine/src/hosting/server-room'
import { roomWorkers, type WorkerRoom } from '../packages/engine/src/hosting/workers'
import { replica } from '../packages/engine/src/network'
import type { Result } from '../packages/engine/src/result'
import { stock, cash, items } from './network-counter'
import { take } from './world-hosting/h2-fixed'

const program = new URL('./world-hosting/worker-game.ts', import.meta.url)
const assignment = (roomId: string) =>
  ({ roomId, type: 'store', recovery: 'volatile', mode: 'create' }) as const
const seat = 'customer'
const buy = (who: PlayIdentity, sequence: number, value: number): CommandRequest => ({
  ...who,
  version: 2,
  kind: 'submit',
  sequence,
  id: 'buy',
  value,
})
const lookup = (who: PlayIdentity, request: CommandRequest) =>
  ({ ...who, version: 2, kind: 'lookup', request }) as const
function denied(result: Result<unknown>, reason: string) {
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'hosting.' + reason)
}
async function tick(room: WorkerRoom, seq: number) {
  take(await room.control({ kind: 'tick', seq, atUs: Math.round((seq * 1e6) / 120) }))
}
async function inspect(room: WorkerRoom) {
  return take(await room.control({ kind: 'inspect' })) as {
    thread: number
    steps: number
    outputs: number[]
    through: number
  }
}

// A v2 lookup includes a second identity. It is larger than the submission
// even when the embedded order consists of a single number.
test('H5-B · a byte-limited seat can query an accepted order during saturation and after reconnect', async () => {
  const pool = roomWorkers({
    program,
    size: 2,
    limits: { bytesPerSeat: 400, pending: 1, outputs: 1, requestsPerSeat: 1 },
    nowUs: () => 0,
  })
  try {
    const a = take(await pool.open(assignment('Audit')))
    const b = take(await pool.open(assignment('Other')))
    assert.notEqual((await inspect(a)).thread, (await inspect(b)).thread)
    const ada = take(await a.join(seat, 'Ada'))
    const order = buy(ada, 1, 2)
    const oversized = { ...order, value: { ['x'.repeat(64)]: 1, ['y'.repeat(64)]: 1 } }
    const sent = pool.inspect().sentBytes
    denied(await a.exchange(seat, oversized), 'capacity')
    denied(await a.exchange(seat, lookup(ada, oversized)), 'capacity')
    const padded = { ...lookup(ada, order), extra: 'x'.repeat(64) }
    denied(await a.exchange(seat, padded), 'invalid')
    const huge = { ...padded, extra: 'x'.repeat(400) }
    denied(await a.exchange(seat, huge), 'capacity')
    assert.equal(pool.inspect().sentBytes, sent)
    const accepted = take(await a.exchange(seat, order))
    assert.equal(accepted.kind, 'accepted')
    denied(await a.exchange(seat, buy(ada, 2, 1)), 'capacity')
    assert.deepEqual(take(await a.exchange(seat, lookup(ada, order))), accepted)

    const peer = take(await b.join(seat, 'Ada'))
    const client = replica('Ada')
    async function purchase(seq: number, amount: number) {
      const q = buy(peer, seq, amount)
      assert.equal(take(await b.exchange(seat, q)).kind, 'accepted')
      await tick(b, seq)
      const result = take(await b.exchange(seat, lookup(peer, q)))
      assert.ok(result.kind === 'final' && result.status === 'applied' && result.step === seq)
      take(client.accept(take(await b.poll(seat, 'Ada')).packet))
      take(await b.control({ kind: 'ack', through: seq }))
      return [stock, cash, items].map((f) => client.read(f))
    }
    // The other thread makes progress while A has a pending reservation.
    assert.deepEqual(await purchase(1, 3), [5, 8, 3])
    await tick(a, 1)
    denied(await a.exchange(seat, buy(ada, 2, 1)), 'capacity')
    const renewed = take(await a.join(seat, 'Ada', ada.scope.participantId))
    const answer = take(await a.exchange(seat, lookup(renewed, order)))
    assert.ok(answer.kind === 'final' && answer.status === 'applied' && answer.step === 1)
    assert.deepEqual([answer.epoch, answer.requestEpoch], [2, 1])
    const polling = a.poll(seat, 'Ada')
    denied(await a.poll(seat, 'Ada'), 'capacity')
    const again = a.exchange(seat, lookup(renewed, order))
    take(await polling)
    assert.deepEqual(take(await again), answer)
    // A has not acknowledged its output yet. B observes cash=8 and buys just one.
    assert.deepEqual(await purchase(2, client.read(cash)! >= 12 ? 2 : 1), [4, 4, 4])
    assert.deepEqual((await inspect(b)).outputs, [3, 1])
    assert.deepEqual((await inspect(a)).outputs, [2])
    assert.equal(take(await a.control({ kind: 'ack', through: 1 })), 1)
    const next = buy(renewed, 2, 1)
    assert.equal(take(await a.exchange(seat, next)).kind, 'accepted')
    await tick(a, 2)
    assert.deepEqual((await inspect(a)).outputs, [2, 1])
    take(await a.close())
    take(await b.close())
    assert.equal(pool.inspect().outstanding, 0)
  } finally {
    await pool.close()
  }
})

test('H5-C/D · a worker stopped by the ingress clock cannot retain a pending job or publish to a new owner', async () => {
  let interrupt: (() => Promise<void>) | undefined
  let stopped: Promise<void> | undefined
  const pool = roomWorkers({
    program,
    size: 1,
    nowUs: () => {
      if (interrupt) {
        const stop = interrupt
        interrupt = undefined
        stopped = stop()
      }
      return 0
    },
  })
  try {
    const a = take(await pool.open(assignment('Clock')))
    interrupt = () => pool.terminate(a.address.worker)
    const pending = a.control({ kind: 'tick', seq: 1, atUs: 8333 })
    assert.ok(stopped)
    await stopped
    assert.equal(pool.inspect().outstanding, 0)
    denied(await pending, 'stale')
    assert.equal(pool.current(a.address), false)
    const current = take(await pool.open(assignment('Clock')))
    assert.equal(
      take(await current.control({ kind: 'late', request: 2, address: a.address })),
      'current',
    )
    assert.equal(pool.inspect().stale, 1)
    const { steps, outputs } = await inspect(current)
    assert.deepEqual([steps, outputs], [0, []])
  } finally {
    await pool.close()
  }
  const { workers, rooms, outstanding } = pool.inspect()
  assert.deepEqual([workers, rooms, outstanding], [0, 0, 0])
})
