import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { counter, items, stock, cash } from './network-counter'
import {
  component,
  entity,
  ref,
  seconds,
  when,
  event,
  emit,
  payload,
  increment,
  set,
  type Result,
} from '../packages/engine/src/composition'
import {
  network,
  replicationContract,
  localOnly,
  replicate,
  clientInput,
  visibleTo,
  serverOnly,
  compileNetwork,
  replica,
  remote,
  httpTransport,
  networkResponse,
  type Message,
} from '../packages/engine/src/network'

function unwrap<T>(result: Result<T>): T {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
const pos = ref('Platform', 'x'),
  count = ref('Platform', 'count')
const spec = network(
  entity(
    'Platform',
    component('x', 0),
    component('count', 0),
    component('serial', 739118),
    when(event('move'), set('x', payload())),
    when(event('add'), increment('count', payload()), emit('accepted')),
  ),
  replicate(pos, serverOnly()),
  replicate(count, clientInput('A', 'add'), visibleTo('A')),
  replicationContract(
    'cargo',
    1,
    replicate(count, clientInput('A', 'add'), visibleTo('A')),
    localOnly(ref('Platform', 'serial')),
  ),
)
test('Loopback TCP: two headless peers, delayed delivery, real dropped responses, retry bounds, cancellation, disconnect and resynchronization', async (t) => {
  const calls: string[] = [],
    outputs: string[] = []
  const host = compileNetwork(spec).server('match1', { onEmit: (o) => outputs.push(o.name) })
  const server = createServer()
  const traffic = new Map<string, string[]>()
  let losses = 0,
    delay = false
  let release!: () => void, seen!: () => void
  const held = new Promise<void>((r) => {
    release = r
  })
  const arrived = new Promise<void>((r) => {
    seen = r
  })
  server.on('request', async (req, res) => {
    const peer = req.headers['x-test-session'] === 'alpha' ? 'A' : 'B'
    let body = ''
    for await (const chunk of req) body += chunk
    const message = JSON.parse(body) as Message
    calls.push(peer + '.' + message.kind)
    const request = new Request('http://localhost/sync', { method: 'POST', body })
    const response = await networkResponse(host, peer, request)
    if (delay && peer === 'B' && message.kind === 'poll') {
      delay = false
      seen()
      await held
    }
    if (losses > 0 && message.kind === 'command') {
      losses--
      res.destroy()
      return
    }
    res.writeHead(response.status, { 'Content-Type': 'application/json' })
    const text = await response.text()
    if (!traffic.has(peer)) traffic.set(peer, [])
    traffic.get(peer)!.push(text)
    res.end(text)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    release()
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    host.dispose()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = 'http://127.0.0.1:' + address.port + '/sync'
  const a = replica('A'),
    b = replica('B')
  const first = remote(a, httpTransport(url, { 'x-test-session': 'alpha' }), {
    attempts: 3,
    deadline: seconds(4),
  })
  const second = remote(b, httpTransport(url, { 'x-test-session': 'beta' }))
  assert.deepEqual(calls, [])
  unwrap(await first.join())
  unwrap(await second.join())
  assert.equal(a.read(count), 0)
  assert.equal(b.read(count), undefined)
  unwrap(host.advanceTo(0.2))
  unwrap(host.send('move', 1, 'Platform'))
  delay = true
  const old = second.sync()
  await arrived
  unwrap(host.advanceTo(0.4))
  unwrap(host.send('move', 4, 'Platform'))
  unwrap(await first.sync())
  unwrap(await second.sync())
  release()
  assert.equal(unwrap(await old).applied, false)
  assert.equal(a.tick, 400000)
  assert.equal(b.tick, a.tick)
  assert.equal(a.read(pos), 4)
  assert.equal(b.read(pos), 4)
  const forbidden = await httpTransport(url, { 'x-test-session': 'beta' })(
    {
      kind: 'command',
      version: 1,
      session: 'match1',
      epoch: b.epoch,
      sequence: 1,
      field: 'Platform.x',
      value: 77,
    },
    new AbortController().signal,
  )
  assert.equal(!forbidden.ok && forbidden.error.code, 'network.authority')
  losses = 1
  const cmd = unwrap(a.command(count, 3, 7))
  const receipt = unwrap(await first.send(cmd))
  assert.ok(receipt.result.ok)
  assert.equal(calls.filter((c) => c === 'A.command').length, 2)
  assert.equal(outputs.length, 1)
  assert.equal(unwrap(await first.sync()).corrections[0].actual, 3)
  assert.equal(a.read(count), 3)
  losses = 4
  const lost = unwrap(a.command(count, 2, 12))
  const failure = await first.send(lost)
  assert.equal(!failure.ok && failure.error.code, 'network.unavailable')
  assert.equal(calls.filter((c) => c === 'A.command').length, 5)
  assert.equal(host.read(count), 5)
  assert.equal(outputs.length, 2)
  const cancelled = new AbortController()
  cancelled.abort()
  const aborted = await first.send(lost, { signal: cancelled.signal })
  assert.equal(!aborted.ok && aborted.error.kind, 'cancelled')
  assert.equal(calls.filter((c) => c === 'A.command').length, 5)
  const rejoined = unwrap(await first.join())
  assert.equal(rejoined.corrections[0].actual, 5)
  assert.equal(a.pending().length, 0)
  assert.equal(a.read(count), 5)
  assert.equal(a.epoch, 2)
  const found = unwrap(await first.confirm(lost))
  assert.equal(found.result.ok, true)
  assert.equal(found.epoch, 1)
  assert.equal(found.sequence, lost.sequence)
  assert.equal(calls.filter((c) => c === 'A.command').length, 5)
  assert.equal(outputs.length, 2)
  unwrap(await first.leave())
  assert.equal(a.read(count), undefined)
  assert.ok(!(await first.sync()).ok)
  unwrap(await second.leave())
  assert.deepEqual(outputs, ['accepted', 'accepted'])
  assert.match(traffic.get('A')!.join(''), /Platform\.count/)
  assert.doesNotMatch(traffic.get('B')!.join(''), /Platform\.count/)
  for (const packets of traffic.values())
    assert.doesNotMatch(packets.join(''), /contracts|serial|739118|cargo/)
})
test('Protocol errors are data, untrusted bodies never select the peer', async () => {
  const host = compileNetwork(spec).server('local')
  const send = async (body: string) =>
    await (
      await networkResponse(host, 'B', new Request('http://localhost/', { method: 'POST', body }))
    ).json()
  const malformed = await send('{')
  assert.equal(malformed.error.code, 'network.format')
  const spoof = await send(JSON.stringify({ version: 1, kind: 'join', peer: 'A' }))
  assert.equal(spoof.error.code, 'schema.invalid')
  const valid = await send(JSON.stringify({ version: 1, kind: 'join' }))
  assert.equal(valid.value.peer, 'B')
  assert.doesNotMatch(JSON.stringify(valid), /Platform.count/)
  host.dispose()
})

test('Two lost HTTP responses retry an identical granted action and debit server-owned funds only once', async (t) => {
  const delivered: number[] = [],
    bodies: string[] = [],
    replies: string[] = []
  const host = compileNetwork(counter()).server('order', { onEmit: (o) => delivered.push(o.value) })
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const request = new Request('http://localhost/order', { method: 'POST', body })
    const response = await networkResponse(host, 'Ada', request)
    const text = await response.text()
    if (JSON.parse(body).kind === 'act') {
      bodies.push(body)
      replies.push(text)
      if (bodies.length < 3) {
        res.destroy()
        return
      }
    }
    res.writeHead(response.status, { 'Content-Type': 'application/json' })
    res.end(text)
  })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    host.dispose()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const ada = replica('Ada')
  const session = remote(ada, httpTransport('http://127.0.0.1:' + addr.port + '/order'), { attempts: 3 })
  unwrap(await session.join())
  const cmd = unwrap(ada.act('buy', 3))
  const paid = unwrap(await session.send(cmd))
  assert.deepEqual(paid.result, { ok: true, value: true })
  assert.equal(bodies.length, 3)
  assert.equal(new Set(bodies).size, 1)
  assert.equal(new Set(replies).size, 1)
  assert.doesNotMatch(
    [...bodies, ...replies].join(''),
    /Counter|unitPrice|purchaseItem|supplied|internal/,
  )
  const order = unwrap(ada.act('buy', 3))
  const rejected = unwrap(await session.send(order))
  assert.equal(!rejected.result.ok && rejected.result.error.code, 'supply.insufficient')
  assert.deepEqual(unwrap(await session.send(order)), rejected)
  unwrap(await session.sync())
  const confirmed = unwrap(await session.confirm(cmd))
  assert.deepEqual(confirmed, paid)
  assert.deepEqual(delivered, [3])
  assert.equal(ada.processed, 2)
  for (const [key, value] of [
    [stock, 5],
    [cash, 8],
    [items, 3],
  ] as const) {
    assert.equal(ada.read(key), value)
    assert.equal(host.read(key), value)
  }
  unwrap(await session.leave())
})
