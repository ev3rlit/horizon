import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cpuTransfer, responder } from '../packages/engine/src/cpu/endpoint.ts'
import { encode, MiB, receiver } from '../packages/engine/src/cpu/wire.ts'
import { executionWorker } from '../packages/engine/src/execution/batch-worker.ts'
import { seriesAdapter, seriesSource } from './fixtures/execution/series.ts'

async function connect(execution) {
  let request = 0
  const packets = []
  const handle = responder({ execution }, (packet, transfer) => {
    packets.push(structuredClone(packet, { transfer }))
    if (packet.chunk) assert.equal(packet.chunk.byteLength, 0)
  })
  async function call(phase, value) {
    const header = {
      kind: 'execution',
      version: 1,
      leaseId: 1,
      slot: 0,
      ownerGeneration: 1,
      session: 1,
      request: ++request,
      packet: 0,
      chunkBytes: MiB,
      phase,
    }
    await handle({ header, size: encode(value).size, value })
    assert.equal(packets.length, 1)
    const packet = packets.shift()
    const charges = []
    const reply = receiver((bytes) => charges.push(bytes))(packet)
    assert.deepEqual(charges, [packet.size * 2 - (packet.moved ?? 0)])
    assert.equal(reply.size, encode(reply.value).size)
    assert.equal(reply.value.ok, true)
    return { packet, result: reply.value.value }
  }
  await call('hello', null)
  return call
}

test('execution advances transfer one encoded frame with ordinary and escaped output values', async () => {
  const adapter = seriesAdapter()
  const outputs = [12, { $cpu: 'undefined', n: -0, text: '마을' }]
  const prepare = adapter.prepare
  const call = await connect(
    executionWorker([
      {
        ...adapter,
        prepare(job, result) {
          const ready = prepare(job, result)
          if (job.work === 'total') return { ...ready, outputs: [outputs[job.seq - 1]] }
          return ready
        },
      },
    ]),
  )
  const scope = { id: 'Gauge', generation: 1 }
  const source = seriesSource([{ scope, config: 1 }])
  const install = await call('install', {
    phase: 'install',
    placement: 'sessions',
    slot: 0,
    width: 1,
    source,
  })
  assert('value' in install.packet)
  for (const [i, expected] of outputs.entries()) {
    const seq = i + 1
    const request = { scope, clock: 'sample', seq, through: seq * 1_000_000, inputs: [], cuts: {} }
    const { packet, result } = await call('run', {
      phase: 'advance',
      publication: seq,
      previous: i,
      items: [{ ordinal: 0, request }],
    })
    assert.equal(packet.part, 0)
    assert.deepEqual(packet.lengths, [packet.size])
    assert.deepEqual(packet.chunk, encode({ ok: true, value: result }).parts[0])
    assert.deepEqual(result.rows[0].row.outputs, [expected])
  }
  const checkpoint = await call('checkpoint', { phase: 'checkpoint', previous: outputs.length })
  assert('value' in checkpoint.packet)
  await call('release', { phase: 'release', previous: outputs.length })
})

test('custom advance-shaped replies retain structured clone aliases and buffer ownership', async () => {
  const shared = { missing: undefined, n: -0, $cpu: 'entries' }
  const bytes = new Uint8Array([4, 5])
  const call = await connect((move) => {
    const result = { phase: 'advance', rows: [shared, shared] }
    return move ? cpuTransfer({ ...result, bytes }, [bytes.buffer]) : result
  })
  for (const move of [false, true]) {
    const { packet, result } = await call('run', move)
    assert('value' in packet)
    assert.equal(result.rows[0], result.rows[1])
    assert.deepEqual(result.rows[0], shared)
    if (move) {
      assert.equal(packet.moved, 2)
      assert.equal(bytes.byteLength, 0)
      assert.deepEqual(result.bytes, new Uint8Array([4, 5]))
    }
  }
})
