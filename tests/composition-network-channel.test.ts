import assert from 'node:assert/strict'
import test from 'node:test'
import { component, entity, ref, seconds } from '../packages/engine/src/composition'
import {
  channelTransport,
  serveChannel,
  network,
  replicate,
  serverOnly,
  compileNetwork,
  replica,
  remote,
  type DataChannel,
} from '../packages/engine/src/network'

class Endpoint extends EventTarget implements DataChannel {
  peer!: Endpoint
  readyState = 1
  bufferedAmount = 0
  hold = false
  queue: string[] = []
  send(data: string) {
    if (this.hold) this.queue.push(data)
    else this.deliver(data)
  }
  deliver(data: string) {
    this.peer.dispatchEvent(new MessageEvent('message', { data }))
  }
}
const join = { kind: 'join', version: 1 } as const
function pair() {
  const a = new Endpoint(),
    b = new Endpoint()
  a.peer = b
  b.peer = a
  return { a, b }
}
const fields = Array.from({ length: 240 }, (_, i) => ref('Point' + i, 'x'))
const plan = compileNetwork(
  network(
    fields.map((signal, i) => entity(signal.entity!, component('x', i))),
    fields.map((f) => replicate(f, serverOnly())),
  ),
)
test('Multipart snapshots finish only after every part, in any order, ignoring duplicates and old replies', async () => {
  const { a, b } = pair(),
    host = plan.server('race')
  b.hold = true
  const receiver = serveChannel(host, 'Ada', b)
  const link = channelTransport(a)
  const client = replica('Ada')
  const session = remote(client, link.transport)
  const ready = session.join()
  const pieces = b.queue.splice(0)
  assert.ok(pieces.length > 1)
  for (const piece of pieces.slice(1).reverse()) {
    b.deliver(piece)
    b.deliver(piece)
  }
  assert.equal(link.inFlight, 1)
  assert.equal(client.online, false)
  b.deliver(pieces[0])
  assert.ok((await ready).ok)
  assert.equal(link.inFlight, 0)
  assert.equal(client.read(fields[239]), 239)
  const later = session.sync()
  for (const old of pieces) b.deliver(old)
  assert.equal(link.inFlight, 1)
  for (const next of b.queue.splice(0)) b.deliver(next)
  assert.ok((await later).ok)
  link.dispose()
  receiver.dispose()
  host.dispose()
})
test('Abort, timeout, mismatched chunks, backpressure and transport closure all release outstanding requests', async () => {
  const { a, b } = pair()
  a.hold = true
  const link = channelTransport(a, { timeout: seconds(0.02) })
  const cancellation = new AbortController()
  const pending = link.transport(join, cancellation.signal)
  cancellation.abort()
  const stopped = await pending
  assert.equal(!stopped.ok && stopped.error.kind, 'cancelled')
  const signal = new AbortController().signal
  const timeout = await link.transport(join, signal)
  assert.equal(!timeout.ok && timeout.error.code, 'network.unavailable')
  assert.equal(link.inFlight, 0)
  const corrupted = link.transport(join, signal)
  const id = JSON.parse(a.queue.at(-1)!).id
  b.deliver(JSON.stringify({ id, part: 1, total: 2, text: 'abc' }))
  b.deliver(JSON.stringify({ id, part: 1, total: 2, text: 'def' }))
  const error = await corrupted
  assert.equal(!error.ok && error.error.code, 'network.format')
  a.bufferedAmount = 4 * 1024 * 1024
  const full = await link.transport(join, signal)
  assert.equal(!full.ok && full.error.code, 'network.backpressure')
  a.bufferedAmount = 0
  const waiting = Array.from({ length: 64 }, () => link.transport(join, signal))
  assert.equal(link.inFlight, 64)
  const busy = await link.transport(join, signal)
  assert.equal(!busy.ok && busy.error.code, 'network.backpressure')
  a.dispatchEvent(new Event('close'))
  link.dispose()
  assert.ok((await Promise.all(waiting)).every((r) => !r.ok && r.error.code === 'network.closed'))
  assert.equal(link.inFlight, 0)
})
test('Closing an old channel after a reconnect cannot end the new peer session', async () => {
  const host = plan.server('rejoin'),
    first = pair(),
    second = pair()
  const left = serveChannel(host, 'Ada', first.b),
    right = serveChannel(host, 'Ada', second.b)
  const a = channelTransport(first.a),
    b = channelTransport(second.a),
    client = replica('Ada')
  assert.ok((await remote(client, a.transport).join()).ok)
  const active = remote(client, b.transport)
  assert.ok((await active.join()).ok)
  assert.equal(client.epoch, 2)
  left.dispose()
  assert.ok((await active.sync()).ok)
  right.dispose()
  assert.equal(host.frame('Ada').ok, false)
  a.dispose()
  b.dispose()
  host.dispose()
})

test(
  'An asynchronous join that finishes after the channel closes releases its new epoch and sends nothing',
  { timeout: 3000 },
  async () => {
    const { a, b } = pair()
    b.hold = true
    const host = plan.server('waiting')
    let finish!: () => void
    const ready = new Promise<void>((resolve) => {
      finish = resolve
    })
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const endpoint = {
      session: host.session,
      async exchange(peer: string, body: unknown) {
        await pending
        const reply = host.exchange(peer, body)
        if (reply.ok && reply.value.kind === 'left') finish()
        return reply
      },
    }
    const receiver = serveChannel(endpoint, 'Ada', b)
    a.send(JSON.stringify({ id: 1, body: join }))
    receiver.dispose()
    release()
    await ready
    assert.deepEqual(b.queue, [])
    assert.equal(host.frame('Ada').ok, false)
    host.dispose()
  },
)
