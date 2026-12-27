// Copied alongside counter.json to an isolated npm consumer. The same file is
// its worker deployment module, so both isolates resolve only installed exports.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { isMainThread } from 'node:worker_threads'
import { hosting } from 'everlight-engine'
import { ref } from 'everlight-engine/composition'
import { compileHosting, roomFragment } from 'everlight-engine/hosting'
import { playClient, startPlayServer } from 'everlight-engine/hosting/server'
import { roomWorkers } from 'everlight-engine/hosting/workers'
import { memoryStore } from 'everlight-engine/persistence'

function take(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}

const policy = JSON.parse(readFileSync(new URL('./counter.json', import.meta.url), 'utf8'))
const rooms = roomFragment('saved', {
  version: 1,
  rooms: [
    {
      id: 'shop',
      world: 'Store',
      owner: 'worldRuntime',
      driver: { kind: 'manual', source: 'manual' },
      publish: { replication: 'sale', after: 'step' },
      recovery: 'durable',
      commands: { version: 2, boundary: 'beforeStep', history: 8 },
    },
  ],
})
const project = {
  version: 1,
  definitions: [{ id: 'Store', game: policy.game, clock: { source: 'manual', hz: 120 } }],
}
const plan = take(compileHosting(rooms, project, { sale: policy }))

// This fixture deliberately uses an in-memory store. Only the first test
// resumes an owner, within the same isolate and against the same store.
export async function openWorkerRoom({ type, roomId, mode }) {
  assert.equal(isMainThread, false)
  const result = await plan.openDurable(type, roomId, { store: memoryStore(), seed: 71, mode })
  if (!result.ok) return result
  const room = result.value
  return {
    ok: true,
    value: {
      ...room,
      async pressure() {
        const state = take(await room.inspect())
        const pending = state.participants.reduce(
          (n, p) => n + p.acceptedThrough - p.finalizedThrough,
          0,
        )
        return { pending, outputs: state.outbox.length }
      },
      control(op) {
        assert.equal(op, 'step')
        return room.step()
      },
    },
  }
}

if (isMainThread) {
  test('H3/H6: the installed session advances one stored shop exactly once and resumes it', async () => {
    const store = memoryStore()
    const space = {
      protocol: 1,
      task: 'Shop',
      fields: ['stock'],
      seats: [{ name: 'customer', actions: ['buy'] }],
    }
    const limits = { capacity: 1, history: 2, maxRows: 1 }
    let room,
      buyer,
      closed = 0
    async function observe(reason) {
      const { packet, point } = take(await room.poll('customer', 'Ada'))
      const stock = packet.fields.find((f) => f.field === 'Counter.stock').value
      return {
        observation: [stock],
        mask: [true],
        reward: 8 - stock,
        reason,
        ticks: point.steps,
        atUs: point.positionUs,
      }
    }
    const sessions = take(
      hosting.trainingSessions(space, limits, () => ({
        async reset(seed) {
          room = take(await plan.openDurable('shop', 'North', { mode: 'create', store, seed }))
          buyer = take(await room.join('customer', 'Ada'))
          return observe('initial')
        },
        async step(actions) {
          assert.deepEqual(actions, [0])
          const order = { ...buyer, version: 2, kind: 'submit', sequence: 1, id: 'buy', value: 2 }
          assert.equal(take(await room.exchange('customer', order)).kind, 'accepted')
          take(await room.step())
          return observe('decision')
        },
        close() {
          closed++
        },
      })),
    )
    const { session, tokens } = take(sessions.openSession({ space, slots: ['North'] }))
    try {
      const first = take(
        await sessions.resetBatch({ session, request: 1, rows: [{ token: tokens[0], seed: 71 }] }),
      )
      assert.deepEqual(first.rows[0].point.observation, [8])
      const order = { session, request: 2, rows: [{ token: first.rows[0].token, actions: [0] }] }
      const result = take(await sessions.stepBatch(order))
      assert.deepEqual(result.rows[0].point.observation, [6])
      assert.deepEqual(take(await sessions.stepBatch(order)), result)
      assert.deepEqual(take(sessions.getResult({ session, request: 2 })), result)
    } finally {
      take(await sessions.closeSession(session))
      if (room) take(await room.close())
    }
    assert.equal(closed, 1)
    const next = take(await plan.openDurable('shop', 'North', { mode: 'resume', store }))
    try {
      const state = take(await next.inspect())
      assert.deepEqual([state.steps, state.positionUs, state.outbox.length], [1, 8333, 1])
    } finally {
      take(await next.close())
    }
  })

  test('H4/H5: HTTP players reach an installed worker without a TypeScript loader', async () => {
    const workers = roomWorkers({ program: new URL(import.meta.url), size: 1 })
    let worker
    const server = take(
      await startPlayServer({
        types: {
          async shop(roomId) {
            const opened = await workers.open({
              type: 'shop',
              roomId,
              recovery: 'durable',
              mode: 'create',
            })
            if (opened.ok) worker = opened.value
            return opened
          },
        },
      }),
    )
    try {
      take(await server.create({ type: 'shop', roomId: 'South', requestId: 'first' }))
      const token = take(await server.assign('South', { seat: 'customer', peer: 'Ada', role: 'player' }))
      const player = playClient(server.url, token)
      take(await player.connect())
      const cash = ref('Counter', 'cash')
      assert.equal(player.read(cash), 20)
      const order = player.command(1, 'buy', 2)
      assert.equal(take(await player.exchange(order)).kind, 'accepted')
      take(await worker.control('step'))
      assert.equal(take(await player.lookup(order)).status, 'applied')
      take(await player.poll())
      assert.equal(player.read(cash), 12)
      take(await player.leave())
    } finally {
      await server.shutdown()
      await workers.close()
    }
    assert.equal(workers.inspect().rooms, 0)
  })
}
