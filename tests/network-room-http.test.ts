import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { type Result } from '../packages/engine/src/composition'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import {
  compileNetwork,
  httpTransport,
  networkResponse,
  remote,
  replica,
} from '../packages/engine/src/network'
import { counter, cash, items } from './network-counter'

function value<T>(outcome: Result<T>) {
  assert.ok(outcome.ok, JSON.stringify(outcome))
  return outcome.value
}

test(
  'A real process exits between SQLite commit and HTTP response. A new server confirms exactly one purchase and restores its outbox',
  { timeout: 20000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'everlight-room-'))
    const file = join(dir, 'shop.sqlite')
    const source = `
    import { DatabaseSync } from 'node:sqlite'
    import { createServer } from 'node:http'
    import { counter } from './tests/network-counter.ts'
    import { sqliteStore } from './packages/engine/src/persistence/sqlite.ts'
    import { compileNetwork, networkResponse } from './packages/engine/src/network/index.ts'
    const db=new DatabaseSync(process.argv[1])
    const store=sqliteStore(db).value
    const result=await compileNetwork(counter()).rooms({
      read:store.read, write(...args) {
        const stored=store.write(...args)
        if(args[1]===1) process.exit(stored.ok?42:43)
        return stored
      }
    }).create('order')
    if(!result.ok) throw Error(JSON.stringify(result.error))
    const server=createServer(async(req,res)=>{
      let body=''
      for await(const chunk of req) body+=chunk
      const request=new Request('http://localhost/trade',{method:'POST',body})
      const response=await networkResponse(result.value,'Ada',request)
      res.writeHead(response.status,{'Content-Type':'application/json'})
      res.end(await response.text())
    })
    server.listen(0,'127.0.0.1',()=>console.log(server.address().port))
  `
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', source, file],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const exited = once(child, 'exit')
    let errors = ''
    child.stderr.on('data', (chunk) => {
      errors += chunk
    })
    t.after(async () => {
      if (child.exitCode === null) child.kill()
      await exited
      rmSync(dir, { recursive: true, force: true })
    })
    const lines = createInterface({ input: child.stdout })
    const address = await Promise.race([
      once(lines, 'line'),
      exited.then(() => {
        throw Error(errors)
      }),
    ])
    const port = Number(address[0])
    assert.ok(port > 0, errors)
    const player = replica('Ada')
    const first = remote(player, httpTransport('http://127.0.0.1:' + port + '/trade'), { attempts: 1 })
    value(await first.join())
    const order = value(player.act('buy', 2))
    const lost = await first.send(order)
    assert.equal(!lost.ok && lost.error.code, 'network.unavailable')
    assert.deepEqual(await exited, [42, null], errors)
    assert.equal(player.read(cash), 20)
    const db = new DatabaseSync(file)
    const store = value(sqliteStore(db))
    const rooms = compileNetwork(counter()).rooms(store)
    const room = value(await rooms.resume('order'))
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const response = await networkResponse(
        room,
        'Ada',
        new Request('http://localhost/trade', { method: 'POST', body }),
      )
      res.end(await response.text())
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
      await room.close()
      db.close()
    })
    const at = server.address()
    assert.ok(at && typeof at === 'object')
    const next = replica('Ada')
    const link = remote(next, httpTransport('http://127.0.0.1:' + at.port + '/trade'))
    value(await link.join())
    assert.equal(next.read(cash), 12)
    assert.equal(next.read(items), 2)
    const receipt = value(await link.confirm(order))
    assert.equal(receipt.session, order.session)
    assert.equal(receipt.result.ok, true)
    assert.deepEqual(
      room.outbox().map((item) => [item.revision, item.index, item.output.value]),
      [[2, 0, 2]],
    )
    assert.equal(room.revision, 3)
    value(await room.acknowledge(2))
    const row = db.prepare('SELECT revision,data FROM everlight_saves').get()
    assert.equal(row?.revision, 4)
    const saved = JSON.parse(String(row?.data))
    assert.deepEqual(saved.outbox, [])
    assert.deepEqual(saved.history[0].deliveries, [{ command: order, receipt }])
    assert.deepEqual(saved.snapshot.base, [6, 12, 2, 4])
  },
)
