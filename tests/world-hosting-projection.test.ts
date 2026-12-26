import test from 'node:test'
import assert from 'node:assert/strict'
import { component, entity, event, payload, ref, set, when } from '../packages/engine/src/composition'
import {
  clientInput,
  compileNetwork,
  hz,
  linear,
  network,
  packetSchema,
  quantize,
  replicate,
  replica,
} from '../packages/engine/src/network'
import { linkNetwork } from '../packages/engine/src/network/link'
import { projectPacket } from '../packages/engine/src/network/projection'
import { counter } from './network-counter'

const address = { peer: 'Ada', session: 'watch', epoch: 1, cursor: 0, tick: 0 }
const shop = [...linkNetwork(counter()).fields.values()]

test('H0-B: check audience before reading and keep each spectator baseline private', () => {
  const point = [8, 20, 0]
  const ada = projectPacket({ ...address, columns: shop, read: (_, i) => point[i] })
  const bo = projectPacket({
    ...address,
    session: 'second',
    peer: 'Bo',
    columns: shop,
    read(column, index) {
      assert.equal(column.name, 'Counter.stock')
      return point[index]
    },
  })
  assert.deepEqual(
    ada.packet.fields.map((f) => [f.field, f.value]),
    [
      ['Counter.stock', 8],
      ['Counter.cash', 20],
      ['Counter.items', 0],
    ],
  )
  assert.deepEqual([...bo.last.keys()], ['Counter.stock'])
  for (const { packet } of [ada, bo]) {
    packetSchema.parse(packet)
    assert.equal(packet.kind, 'snapshot')
    assert.equal(packet.processed, 0)
    assert.equal(packet.cursor, 1)
    assert.equal('actions' in packet, false)
    assert.ok(packet.fields.every((f) => f.writable === false && Object.isFrozen(f)))
    assert.ok(Object.isFrozen(packet) && Object.isFrozen(packet.fields))
    assert.doesNotMatch(JSON.stringify(packet), /unitPrice|purchaseItem|buy/)
  }
  assert.doesNotMatch(JSON.stringify(bo.packet), /cash|items/)
})

const x = ref('Lift', 'x')
const position = network(
  entity('Lift', component('x', 1), when(event('move'), set('x', payload()))),
  replicate(x, clientInput('Ada', 'move'), hz(10), linear(), quantize(0.5)),
)
const columns = [...linkNetwork(position).fields.values()]

test('H0-B: observing a client-owned signal gives no write rights and resync samples the new point', () => {
  const first = projectPacket({ ...address, columns, read: () => 1.1 })
  const viewer = replica('Ada')
  assert.ok(viewer.accept(first.packet).ok)
  assert.equal(viewer.command(x, 8).ok, false)
  assert.deepEqual(first.packet.fields, [
    { field: 'Lift.x', value: 1, tick: 0, linear: true, writable: false },
  ])
  const next = { ...address, columns, tick: 1000, cursor: 1, last: first.last }
  const kept = projectPacket({ ...next, after: 1, read: () => assert.fail('still rate limited') })
  assert.equal(kept.packet.kind, 'delta')
  assert.equal(kept.packet.base, 1)
  assert.deepEqual(kept.packet.fields, [])
  assert.equal(kept.last.get('Lift.x')?.tick, 0)
  const reset = projectPacket({ ...next, cursor: 2, last: kept.last, after: 999, read: () => 2.4 })
  assert.equal(reset.packet.kind, 'snapshot')
  assert.equal(reset.packet.cursor, 3)
  assert.deepEqual(reset.packet.fields, [
    { field: 'Lift.x', value: 2.5, tick: 1000, linear: true, writable: false },
  ])
  assert.equal(first.last.get('Lift.x')?.value, 1)
  assert.ok(viewer.accept(reset.packet).ok)
  assert.equal(viewer.read(x), 2.5)
})

test('H0-D: a failed projection leaves every prior row available for retry', () => {
  const first = projectPacket({ ...address, columns: shop, read: (_, i) => [8, 20, 0][i] })
  const next = { ...address, columns: shop, cursor: 1, after: 1, tick: 8333, last: first.last }
  assert.throws(
    () =>
      projectPacket({
        ...next,
        read(_, i) {
          if (i === 1) throw Error('unavailable')
          return 6
        },
      }),
    /unavailable/,
  )
  const retry = projectPacket({ ...next, read: (_, i) => [6, 12, 2][i] })
  assert.deepEqual(
    [...first.last.values()].map((row) => row.value),
    [8, 20, 0],
  )
  assert.equal(retry.packet.kind, 'delta')
  assert.equal(retry.packet.cursor, 2)
  assert.deepEqual(retry.packet.fields, [
    { field: 'Counter.stock', value: 6, tick: 8333 },
    { field: 'Counter.cash', value: 12, tick: 8333 },
    { field: 'Counter.items', value: 2, tick: 8333 },
  ])
})

test('v1 retains its sampling interval on full packets and reconciles a write immediately', () => {
  const host = compileNetwork(position).server('lift', { seed: 71 })
  try {
    const join = host.join('Ada')
    assert.ok(join.ok)
    assert.equal(join.value.kind, 'snapshot')
    assert.ok(join.value.fields[0].writable)
    assert.ok(host.send('move', 3, 'Lift').ok)
    const full = host.frame('Ada', 999)
    assert.ok(full.ok)
    assert.equal(full.value.fields[0].value, 1)
    const receipt = host.receive('Ada', {
      kind: 'command',
      version: 1,
      session: 'lift',
      epoch: 1,
      sequence: 1,
      field: 'Lift.x',
      value: 5,
    })
    assert.ok(receipt.ok && receipt.value.result.ok)
    const delta = host.frame('Ada', full.value.cursor)
    assert.ok(delta.ok)
    assert.equal(delta.value.kind, 'delta')
    assert.equal(delta.value.processed, 1)
    assert.deepEqual(delta.value.fields, [{ field: 'Lift.x', value: 5, tick: 0 }])
  } finally {
    host.dispose()
  }
})
