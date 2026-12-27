import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { playClient, startPlayServer } from '../packages/engine/src/hosting/server'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import type { SaveStore } from '../packages/engine/src/persistence/store'
import { cash } from './network-counter'
import { take } from './world-hosting/h2-fixed'
import { durableShops, restartExample } from './world-hosting/server'

test(
  'H4-D · new HTTP process recovers only the saved room with the original verdict and outbox',
  { timeout: 60000 },
  async () => {
    const result = await restartExample()
    assert.deepEqual(result.rooms, [2, 1])
    assert.deepEqual(result.terms, [1, 2])
    assert.deepEqual(result.results, ['accepted', 'final', 'applied'])
    assert.deepEqual(result.buyer, [6, 12, 2])
    assert.deepEqual(result.viewer, [['Counter.stock', 6]])
    assert.equal(result.before.steps, 1)
    assert.equal(result.before.deliveries.length, 1)
    assert.deepEqual(result.before.deliveries[0].slice(1), [0, 2])
    assert.deepEqual(result.before, result.after)
  },
)

test('H4-D · a pending SQLite admission in A does not block actual HTTP work on B', async () => {
  const db = new DatabaseSync(':memory:')
  const storage = take(sqliteStore(db))
  let release!: () => void, entered!: () => void
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const delay = new Promise<void>((resolve) => {
    release = resolve
  })
  let block = false
  const delayed: SaveStore = {
    read: storage.read,
    async write(...args) {
      if (block) {
        entered()
        await delay
      }
      return storage.write(...args)
    },
  }
  const plan = durableShops()
  const a = take(await plan.openDurable('store', 'Alpha', { mode: 'create', store: delayed, seed: 71 }))
  const b = take(await plan.openDurable('store', 'Beta', { mode: 'create', store: storage, seed: 71 }))
  const server = take(
    await startPlayServer({
      types: { saved: (roomId) => ({ ok: true, value: roomId === 'Alpha' ? a : b }) },
    }),
  )
  try {
    async function player(roomId: string) {
      take(await server.create({ type: 'saved', requestId: roomId, roomId }))
      const c = playClient(
        server.url,
        take(await server.assign(roomId, { role: 'player', peer: 'Ada', seat: 'customer' })),
      )
      take(await c.connect())
      return c
    }
    const alice = await player('Alpha'),
      bea = await player('Beta')
    block = true
    const pending = alice.exchange(alice.command(1, 'buy', 2))
    await started
    const request = bea.command(1, 'buy', 2)
    assert.equal(take(await bea.exchange(request)).kind, 'accepted')
    take(await b.step())
    assert.equal(take(await bea.lookup(request)).kind, 'final')
    take(await bea.poll())
    assert.equal(bea.read(cash), 12)
    assert.equal(server.inspect().pending, 1)
    release()
    assert.equal(take(await pending).kind, 'accepted')
    take(await a.step())
    assert.deepEqual(
      [take(await a.inspect()).outbox.length, take(await b.inspect()).outbox.length],
      [1, 1],
    )
  } finally {
    release()
    take(await server.shutdown())
    db.close()
  }
})
