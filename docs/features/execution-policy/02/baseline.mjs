// P0 only: reproduce the v1 responder boundary in-process, with actual handlers.
// No timing samples, no replacement of the production pool, no live user work.
import assert from 'node:assert/strict'
import { responder } from '../../../../packages/engine/src/cpu/endpoint.ts'
import { encode, MiB } from '../../../../packages/engine/src/cpu/wire.ts'
import { executionWorker } from '../../../../packages/engine/src/execution/index.ts'
import { seriesAdapter, seriesSource } from '../../../../tests/fixtures/execution/series.ts'

function endpoint() {
  const adapter = seriesAdapter()
  const received = []
  const accept = responder({ execution: executionWorker([adapter]) }, (p) => received.push(p))
  return async (lease, request, phase, value) => {
    const header = {
      version: 1,
      kind: 'execution',
      leaseId: lease,
      session: lease,
      ownerGeneration: lease,
      slot: 0,
      request,
      packet: 0,
      chunkBytes: MiB,
      phase,
    }
    await accept({ header, value, size: encode(value).size })
    assert.equal(received.length, 1)
    const reply = received.pop()
    assert.deepEqual(reply.header, header)
    assert.equal(reply.value.ok, true, JSON.stringify(reply.value.error))
    return reply.value.value
  }
}
const send = endpoint()
const hello = { version: 1, kind: 'execution' }
const source = seriesSource([{ scope: { id: 'one', generation: 1 }, config: 1 }])
assert.deepEqual(await send(1, 1, 'hello', null), hello)
const installed = await send(1, 2, 'install', {
  phase: 'install',
  placement: 'sessions',
  width: 1,
  slot: 0,
  source,
})
assert.deepEqual(installed.scopes, [source.sessions[0].scope])
const release = { phase: 'release', previous: 0 }
assert.deepEqual(await send(1, 3, 'release', release), release)
await assert.rejects(send(2, 1, 'hello', null), (e) => e.data?.code === 'execution.workerProtocol')
assert.deepEqual(await endpoint()(2, 1, 'hello', null), hello)
console.log('P0: clean release, old v1 responder refuses request 1 of lease 2, new responder accepts it')
