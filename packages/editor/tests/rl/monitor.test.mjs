import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createMonitor } from '../../scripts/rl/monitor.mjs'

const require = createRequire(new URL('../../../hosting-grpc/package.json', import.meta.url))
const grpc = require('@grpc/grpc-js')
const proto = require('@grpc/proto-loader').loadSync(
  fileURLToPath(new URL('../../scripts/rl/monitor.proto', import.meta.url)),
  { defaults: true, oneofs: true },
)
const { TrainingMonitor } = grpc.loadPackageDefinition(proto).everlight.editor.monitor.v1
async function fixture(t) {
  const events = []
  const server = await createMonitor({
    runId: 'run',
    attemptId: 'a',
    task: 'task',
    spaceSha: 's',
    specSha: 'w',
    onEvent: (e) => events.push(e),
  })
  const { credential, address, ...scope } = server.config
  const client = new TrainingMonitor(address, grpc.credentials.createInsecure())
  t.after(async () => {
    client.close()
    await server.close()
  })
  const call = () => client.Observe({ deadline: Date.now() + 3000 })
  const hello = () => {
    const nonce = randomUUID()
    const proof = createHmac('sha256', Buffer.from(credential, 'hex'))
      .update('client/Observe/' + nonce)
      .digest()
    return { ...scope, major: 1, features: ['Observe'], nonce, proof }
  }
  const event = (seq, kind = 'Buffered') => ({
    event: { seq, json: Buffer.from(JSON.stringify({ seq, kind, ...scope })) },
  })
  return { events, server, hello, call, event }
}

async function request(stream, body) {
  const result = once(stream, 'data')
  stream.write(body)
  return (await result)[0]
}

test('P3-D · replay precedes an acknowledgement, duplicate packets are idempotent and gaps stay explicit', async (t) => {
  const { call, hello, events, event } = await fixture(t)
  const stream = call()
  assert.equal((await request(stream, { hello: hello() })).welcome.ackThrough, 0)
  assert.equal((await request(stream, event(1))).ack, 1)
  assert.deepEqual((await request(stream, event(3))).replay, { first: 2, last: 2 })
  assert.equal((await request(stream, event(2))).ack, 3)
  assert.equal((await request(stream, event(3))).ack, 3)
  assert.equal((await request(stream, { gap: { first: 4, last: 6, cause: 'capacity' } })).ack, 6)
  stream.end()
  await once(stream, 'end')
  const reconnect = call()
  assert.equal((await request(reconnect, { hello: hello() })).welcome.ackThrough, 6)
  assert.equal((await request(reconnect, event(7))).ack, 7)
  assert.equal((await request(reconnect, event(8))).ack, 8)
  assert.deepEqual((await request(reconnect, event(10))).replay, { first: 9, last: 9 })
  assert.equal((await request(reconnect, event(9))).ack, 10)
  assert.equal((await request(reconnect, event(10))).ack, 10)
  assert.deepEqual(
    events.map((e) => e.seq),
    [1, 2, 3, 6, 7, 8, 9, 10],
  )
  assert.equal(events[3].kind, 'Gap')
  const error = once(reconnect, 'error')
  reconnect.write(event(7, 'Selected'))
  assert.equal((await error)[0].code, grpc.status.INVALID_ARGUMENT)
  assert.equal(events.length, 8)
})

test('P3-D · a wrong scope, incompatible version or proof cannot register a stream', async (t) => {
  const { call, hello, events, server } = await fixture(t)
  assert.equal(server.command({ op: 'pause', expectedRevision: 0, commandId: 'x' }), false)
  for (const patch of [
    { major: 2 },
    { minMinor: 1 },
    { attemptId: 'b' },
    { proof: Buffer.alloc(32) },
    { features: ['Control'] },
  ]) {
    const stream = call()
    const error = once(stream, 'error')
    stream.write({ hello: { ...hello(), ...patch } })
    assert.equal((await error)[0].code, grpc.status.UNAUTHENTICATED)
  }
  assert.deepEqual(events, [])
})
