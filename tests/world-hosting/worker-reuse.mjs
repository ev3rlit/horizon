// Release the old supervisor before opening the same room on the direct driver.
// Run with node --import tsx tests/world-hosting/worker-reuse.mjs
import assert from 'node:assert/strict'
import { roomWorkers } from '../../packages/engine/src/hosting/workers.ts'
import { take } from './h2-fixed.ts'
import { openWorkerRoom } from './worker-game.ts'
import { replica } from '../../packages/engine/src/network/index.ts'
import { items, stock, cash } from '../network-counter.ts'
const program = new URL('./worker-game.ts', import.meta.url)
const budget = { pending: 1, outputs: 1, maxSteps: 12 },
  nowUs = () => 0
const spec = { roomId: 'Fallback', type: 'store', recovery: 'volatile', mode: 'create' }
const pool = roomWorkers({
  program,
  size: 1,
  limits: { ...budget, bytesPerSeat: 420, roomsPerWorker: 1 },
  nowUs,
})
async function replay(room) {
  const who = take(await room.join('customer', 'Ada'))
  const viewer = replica('Ada')
  const states = []
  for (const [sequence, amount, atUs] of [
    [1, 1, 8333],
    [2, 2, 16667],
  ]) {
    const request = { ...who, version: 2, kind: 'submit', sequence, id: 'buy', value: amount }
    const accepted = take(await room.exchange('customer', request))
    assert.equal(accepted.kind, 'accepted')
    take(await room.control({ kind: 'tick', seq: sequence, atUs }, budget))
    const verdict = take(
      await room.exchange('customer', { ...who, version: 2, kind: 'lookup', request }),
    )
    assert.deepEqual(
      [verdict.kind, verdict.status, verdict.step, verdict.point.positionUs],
      ['final', 'applied', sequence, atUs],
    )
    take(viewer.accept(take(await room.poll('customer', 'Ada')).packet))
    states.push([stock, cash, items].map((f) => viewer.read(f)))
    take(await room.control({ kind: 'ack', through: sequence }, budget))
  }
  const { steps, outputs, through } = take(await room.control({ kind: 'inspect' }, budget))
  assert.deepEqual(
    { states, steps, outputs, through },
    {
      states: [
        [7, 16, 1],
        [5, 8, 3],
      ],
      steps: 2,
      outputs: [1, 2],
      through: 2,
    },
  )
}
const generations = 128
try {
  let previous
  for (let i = 0; i < generations; i++) {
    const room = take(await pool.open(spec))
    if (previous) {
      assert.ok(
        room.address.generation > previous.generation && room.address.ownerTerm > previous.ownerTerm,
      )
      assert.equal(pool.current(previous), false)
    }
    previous = room.address
    if (i === 0)
      assert.equal((await pool.open({ ...spec, roomId: 'More' })).error.code, 'hosting.capacity')
    await replay(room)
    take(await room.close())
    assert.equal(pool.current(previous), false)
    assert.deepEqual([pool.inspect().rooms, pool.inspect().outstanding], [0, 0])
  }
} finally {
  await pool.close()
}
const { workers, rooms, outstanding } = pool.inspect()
assert.deepEqual([workers, rooms, outstanding], [0, 0, 0])
const direct = take(await openWorkerRoom(spec, { nowUs, budget }))
try {
  await replay(direct)
} finally {
  take(await direct.close())
}
console.log(JSON.stringify({ generations, directReplays: 1, workers, rooms, outstanding }))
