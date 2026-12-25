import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Result } from '../packages/engine/src/composition'
import {
  compileNetwork,
  networkResponse,
  remote,
  httpTransport,
  replica,
} from '../packages/engine/src/network'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import { orders, balance, shipments } from './network-order'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('HTTP retries the same record after response loss. A re-opened SQLite room confirms reordered keys and rejects overrides of host values', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-freight-'))
  const file = join(dir, 'world.sqlite')
  let db = new DatabaseSync(file)
  const plan = compileNetwork(orders())
  let room = value(await plan.rooms(value(sqliteStore(db))).create('dock'))
  const sent: string[] = [],
    responses: string[] = [],
    bodies: string[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const bytes of req) body += bytes
    bodies.push(body)
    const result = await networkResponse(
      room,
      'Ada',
      new Request('http://localhost/request', { method: 'POST', body }),
    )
    const raw = await result.text()
    responses.push(raw)
    if (JSON.parse(body).kind === 'act') {
      sent.push(body)
      if (sent.length === 1) {
        res.destroy()
        return
      }
    }
    res.writeHead(result.status, { 'Content-Type': 'application/json' })
    res.end(raw)
  })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    await room.close()
    if (db.isOpen) db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const socket = server.address()
  assert.ok(socket && typeof socket === 'object')
  const transport = httpTransport('http://127.0.0.1:' + socket.port + '/shop')
  const first = replica('Ada'),
    session = remote(first, transport, { attempts: 3 })
  value(await session.join())
  const original = value(first.act('buy', { quantity: 3, freight: 2.5 }))
  const paid = value(await session.send(original))
  assert.equal(paid.result.ok, true)
  assert.equal(sent.length, 2)
  assert.equal(sent[0], sent[1])
  assert.equal(responses[1], responses[2])
  assert.deepEqual(
    value(await session.send({ ...original, value: { freight: 2.5, quantity: 3 } })),
    paid,
  )
  value(await session.sync())
  assert.equal(first.read(balance), 26.5)
  assert.equal(first.read(shipments), 1)
  assert.equal(room.revision, 2)
  assert.doesNotMatch([...bodies, ...responses].join(''), /unitCost|orderSigned|billed/)
  await room.close()
  db.close()
  db = new DatabaseSync(file)
  room = value(await plan.rooms(value(sqliteStore(db))).resume('dock'))
  const next = replica('Ada'),
    link = remote(next, transport)
  value(await link.join())
  const confirmation = value(await link.confirm({ ...original, value: { freight: 2.5, quantity: 3 } }))
  assert.deepEqual(confirmation, paid)
  const changed = await link.confirm({ ...original, value: { freight: 2, quantity: 3 } })
  assert.equal(!changed.ok && changed.error.code, 'network.conflict')
  const pending = value(next.act('buy', { quantity: 1, freight: 1 }))
  const forged = await link.send({ ...pending, value: { quantity: 1, freight: 1, unitCost: 1 } })
  assert.equal(!forged.ok && forged.error.code, 'network.argument')
  assert.equal(room.revision, 3)
  assert.equal(room.read(balance), 26.5)
  assert.deepEqual(
    room.outbox().map((item) => item.output.value),
    [23.5],
  )
  assert.ok(value(await link.send(pending)).result.ok)
  value(await link.sync())
  assert.equal(next.read(balance), 18.5)
  assert.equal(next.read(shipments), 2)
  assert.deepEqual(
    room.outbox().map((item) => item.output.value),
    [23.5, 8],
  )
  assert.doesNotMatch(responses.join(''), /unitCost|orderSigned|billed/)
  const row = db.prepare('SELECT revision,data FROM everlight_saves').get()
  assert.equal(row?.revision, 4)
  const archive = JSON.parse(String(row?.data))
  assert.deepEqual(
    archive.history[0].deliveries.map((d: { command: unknown }) => d.command),
    [original, pending],
  )
  await link.leave()
})
