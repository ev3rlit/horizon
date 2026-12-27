import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { playClient, startPlayServer } from '../packages/engine/src/hosting/server'
import { roomWorkers, type WorkerRoom } from '../packages/engine/src/hosting/workers'
import type { DurableStatus } from '../packages/engine/src/hosting/index'
import { replica } from '../packages/engine/src/network'
import { cash, stock, items } from './network-counter'
import { take } from './world-hosting/h2-fixed'

test('H5-C · real HTTP players reach an isolated worker while an abruptly terminated SQLite owner recovers a reservation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-h5-'))
  const spec = {
    type: 'store',
    roomId: 'North',
    recovery: 'durable',
    mode: 'create',
    data: { file: join(dir, 'north.sqlite') },
  } as const
  const supervisor = roomWorkers({
    program: new URL('./world-hosting/worker-durable.ts', import.meta.url),
    size: 2,
    nowUs: () => 0,
  })
  const inspect = async (room: WorkerRoom) => take(await room.control('inspect')) as DurableStatus
  let south: WorkerRoom
  const api = take(
    await startPlayServer({
      types: {
        store: async (roomId) => {
          const r = await supervisor.open({
            type: 'store',
            roomId,
            recovery: 'volatile',
            mode: 'create',
          })
          if (r.ok) south = r.value
          return r
        },
      },
    }),
  )
  try {
    const a = take(await supervisor.open(spec))
    const p = take(await a.join('customer', 'Ada'))
    const order = { ...p, version: 2, kind: 'submit', sequence: 1, id: 'buy', value: 2 } as const
    const admitted = take(await a.exchange('customer', order))
    assert.equal(admitted.kind, 'accepted')
    const before = await inspect(a)
    assert.deepEqual(
      [before.steps, before.participants[0].acceptedThrough, before.outbox.length],
      [0, 1, 0],
    )
    take(await api.create({ type: 'store', roomId: 'South', requestId: 'first' }))
    const credential = take(await api.assign('South', { seat: 'customer', peer: 'Ada', role: 'player' }))
    const client = playClient(api.url, credential)
    take(await client.connect())
    const q = client.command(1, 'buy', 1)
    assert.notEqual(south!.address.worker, a.address.worker)
    const start = performance.now()
    await supervisor.terminate(a.address.worker)
    assert.equal(supervisor.current(a.address), false)
    const resume = supervisor
      .open({ ...spec, mode: 'resume' })
      .then((r) => ({ r, durationMs: performance.now() - start }))
    const b = take(await client.exchange(q))
    assert.equal(b.kind, 'accepted')
    take(await south!.control({ kind: 'tick', seq: 1, atUs: 8333 }))
    assert.equal(take(await client.lookup(q)).kind, 'final')
    take(await client.poll())
    assert.equal(client.read(cash), 16)
    const { r, durationMs } = await resume
    const next = take(r)
    const recovered = await inspect(next)
    assert.ok(recovered.ownerTerm > before.ownerTerm && recovered.generation > before.generation)
    assert.equal(recovered.steps, 0)
    const viewer = replica('Ada')
    const person = take(await next.join('customer', 'Ada', p.scope.participantId))
    const lookup = { ...person, version: 2, kind: 'lookup', request: order } as const
    assert.equal(take(await next.exchange('customer', lookup)).kind, 'accepted')
    t.diagnostic('SQLite worker recovery ms ' + durationMs.toFixed(3))
    assert.equal((await next.exchange('customer', order)).ok, false)
    take(await next.control('step'))
    const final = take(await next.exchange('customer', lookup))
    assert.ok(final.kind === 'final' && final.status === 'applied')
    take(viewer.accept(take(await next.poll('customer', 'Ada')).packet))
    assert.deepEqual(
      [stock, cash, items].map((f) => viewer.read(f)),
      [6, 12, 2],
    )
    const after = await inspect(next)
    assert.deepEqual(
      [after.steps, after.outbox.length, after.participants[0].finalizedThrough],
      [1, 1, 1],
    )
    await supervisor.terminate(next.address.worker)
    const last = take(await supervisor.open({ ...spec, mode: 'resume' }))
    const renewed = take(await last.join('customer', 'Ada', p.scope.participantId))
    const original = take(await last.exchange('customer', { ...lookup, ...renewed }))
    assert.ok(original.kind === 'final' && original.status === 'applied')
    assert.deepEqual(original.point, final.point)
    assert.deepEqual((await inspect(last)).outbox, after.outbox)
    take(await client.leave())
    take(await api.shutdown())
    take(await last.close())
    assert.equal(supervisor.inspect().rooms, 0)
  } finally {
    await api.shutdown()
    await supervisor.close()
    await rm(dir, { recursive: true, force: true })
  }
})
