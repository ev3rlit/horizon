import {
  decode,
  encode,
  encodeCheckpoint,
  transmit,
  limit,
  receiver,
  MiB,
} from '../../packages/engine/src/cpu/wire.js'
import { createCpuPool, claimCpu } from '../../packages/engine/src/cpu/internal.js'
import { responder, cpuTransfer } from '../../packages/engine/src/cpu/endpoint.js'

export async function verifyWire(assert) {
  for (const [phase, megabytes] of [
    ['run', 8],
    ['install', 16],
    ['checkpoint', 32],
  ]) {
    const header = {
      kind: 'execution',
      version: 1,
      leaseId: 1,
      slot: 0,
      ownerGeneration: 1,
      session: 1,
      request: 1,
      packet: 0,
      chunkBytes: MiB,
      phase,
    }
    const size = megabytes * MiB
    assert.equal(limit(phase), size)
    const metadata = encode(new Uint8Array()).size
    const payload = new Uint8Array(size - metadata + 1)
    const exact = payload.subarray(0, -1)
    exact[exact.length - 1] = 99
    let packets = 0,
      answer,
      reserved = 0
    const receive = receiver((n) => (reserved += n))
    function send(packet) {
      assert.equal(packet.header.packet, packets++)
      assert(packet.chunk.byteLength <= MiB)
      answer = receive(packet)
    }
    transmit(send, header, exact, encode(exact))
    assert.equal(packets, megabytes + 1)
    assert.equal(answer.value.at(-1), 99)
    assert.equal(answer.value.byteLength, size - metadata)
    assert.equal(reserved, size * 2)
    assert.throws(() => transmit(send, header, payload, encode(payload)), /workerCapacity/)
    assert.equal(packets, megabytes + 1)
    assert.throws(
      () =>
        receive({ header, size: size + 1, lengths: [size + 1], part: 0, chunk: exact.subarray(0, 1) }),
      /workerProtocol/,
    )
    assert.equal(reserved, size * 2)
  }

  // Exercise the exact live budget for a response with and without ownership transfer.
  // A rejected reply must release both reservations without exposing a partial result.
  for (const transfer of [false, true]) {
    const input = new Uint8Array(128)
    const output = new Uint8Array(4096)
    const cost =
      2 * (encode(input).size + encode({ ok: true, value: output }).size) -
      (transfer ? input.byteLength + output.byteLength : 0)
    for (const delta of [0, -1]) {
      const root = createCpuPool(1, cost + delta, (_, receive) => {
        const handle = responder(
          { execution: () => (transfer ? cpuTransfer(output, [output.buffer]) : output) },
          receive,
        )
        return { send: handle, async terminate() {} }
      })
      try {
        const lease = claimCpu(root, 1)
        const task = lease.call(0, 'execution', input, transfer ? { transfer: [input.buffer] } : {})
        if (!delta) assert.equal((await task).length, output.length)
        else await assert.rejects(task, /workerCapacity/)
        await lease.release()
      } finally {
        await root.close()
      }
      assert.deepEqual(root.inspect(), { used: 0, retiring: 0, pending: 0, bytes: 0 })
    }
  }
}

export function verifyCheckpointWire(assert) {
  const plain = { world: '마을', rows: [1, 0, true, null, '🔋', '"$cpu"', '\\u0024cpu'] }
  const special = {
    value: -0,
    absent: undefined,
    nested: [undefined, { $cpu: 'minusZero', entries: [{ $cpu: 'entries', a: undefined }] }],
    ...JSON.parse('{"__proto__":{"a":1}}'),
  }
  const binary = { a: new Float32Array([-0, 1]), b: new Uint8Array([1, 2]), c: new ArrayBuffer(4) }
  for (const data of [plain, special, binary, [plain, special, binary]]) {
    const encoded = encodeCheckpoint(data)
    assert.deepEqual(encoded, encode(data))
    const copy = decode(encoded.parts)
    assert.deepEqual(copy, data)
    if (data === special) {
      assert(Object.hasOwn(copy, 'absent') && Object.hasOwn(copy.nested, 0))
      assert(Object.is(copy.value, -0))
      assert.equal(Object.getPrototypeOf(copy), Object.prototype)
    }
  }
  assert(Object.is(decode([new TextEncoder().encode('[{"\\u0024cpu":"minusZero"}]')]), -0))
  for (const n of [NaN, Infinity, -Infinity])
    assert.throws(() => encodeCheckpoint({ n }), /Unrepresentable/)

  for (const data of [plain, special]) {
    const size = encode(data).size
    for (const chunkBytes of [1, size - 1, size, size + 1]) {
      const header = {
        kind: 'resident',
        phase: 'checkpoint',
        version: 1,
        leaseId: 1,
        slot: 0,
        ownerGeneration: 1,
        session: 1,
        request: 1,
        packet: 0,
        chunkBytes,
      }
      const encoded = encodeCheckpoint(data)
      let count = 0,
        result,
        charge = 0
      const receive = receiver((amount) => {
        charge += amount
      })
      transmit(
        (packet, transfer) => {
          assert.equal(packet.header.packet, count++)
          assert(packet.chunk && packet.chunk.byteLength <= chunkBytes)
          assert.equal(transfer.length, 1)
          assert.equal(transfer[0], packet.chunk.buffer)
          const moved = structuredClone(packet, { transfer })
          assert.equal(packet.chunk.byteLength, 0)
          result = receive(moved)
        },
        header,
        data,
        encoded,
      )
      assert.equal(count, Math.ceil(size / chunkBytes))
      if (size <= chunkBytes) assert.equal(encoded.parts[0].byteLength, 0)
      assert.deepEqual(result.value, data)
      assert.equal(result.size, size)
      assert.equal(charge, size * 2)
      // Direct replies produced by an earlier worker are still accepted.
      if (chunkBytes >= size) {
        assert.deepEqual(receiver()({ header, size, value: data }).value, data)
        const packet = { header, size, part: 0, chunk: encode(data).parts[0], lengths: [size] }
        for (const bad of [
          { part: 1 },
          { lengths: [size - 1] },
          { moved: size },
          { header: { ...header, packet: 1 } },
        ])
          assert.throws(() => receiver()({ ...packet, ...bad }), /workerProtocol/)
      }
    }
  }
}
