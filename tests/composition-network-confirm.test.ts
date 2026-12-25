import test from 'node:test'
import assert from 'node:assert/strict'
import {
  err,
  issue,
  ok,
  ref,
  type Result,
  component,
  entity,
  when,
  event,
  increment,
} from '../packages/engine/src/composition'
import {
  clientInput,
  compileNetwork,
  network,
  remote,
  replica,
  replicate,
  type Receipt,
  type Command,
  type Transport,
} from '../packages/engine/src/network'
import { counter, cash } from './network-counter'

function value<T>(outcome: Result<T>) {
  assert.ok(outcome.ok, JSON.stringify(outcome))
  return outcome.value
}
function code(outcome: Result<unknown>, expected: string) {
  assert.ok(!outcome.ok)
  assert.equal(outcome.error.code, expected)
}
const unavailable = () => err(issue('network.unavailable', { phase: 'effect' }))

test('A lost purchase response is recoverable after reconnect. A missing input is never executed by confirmation', async () => {
  const heard: number[] = []
  const host = compileNetwork(counter()).server('first', { onEmit: (o) => heard.push(o.value) })
  const ada = replica('Ada'),
    bo = replica('Bo')
  let receipts = 0,
    checks = 0
  let recorded: Receipt | undefined
  const recover: Transport = async (message) => {
    if (message.kind === 'confirm') {
      checks++
      if (checks < 3) return unavailable()
    }
    const response = host.exchange('Ada', message)
    if (response.ok && response.value.kind === 'receipt') {
      recorded = response.value
      receipts++
      return unavailable()
    }
    return response
  }
  const link = remote(ada, recover)
  const spectator = remote(bo, async (m) => host.exchange('Bo', m))
  value(await link.join())
  value(await spectator.join())
  const buy = value(ada.act('buy', 3))
  code(await link.send(buy), 'network.unavailable')
  const notSent = value(ada.act('buy', 2))
  assert.equal(receipts, 3)
  assert.equal(ada.pending().length, 2)
  assert.equal(host.read(cash), 8)
  value(await link.leave())
  value(await link.join())
  assert.equal(ada.read(cash), 8)
  assert.equal(ada.processed, 1)
  const before = host.snapshot(),
    cursor = ada.cursor
  const receipt = value(await link.confirm(buy))
  assert.deepEqual(receipt, recorded)
  assert.equal(receipt.epoch, 1)
  assert.equal(ada.epoch, 2)
  assert.equal(checks, 3)
  code(await link.confirm(notSent), 'network.unprocessed')
  code(await link.confirm({ ...buy, value: 2 }), 'network.conflict')
  code(await link.confirm({ ...buy, epoch: 2 }), 'network.conflict')
  code(await spectator.confirm(buy), 'network.authority')
  code(await link.send(buy), 'network.epoch')
  code(host.receive('Ada', { ...buy, epoch: 2 }), 'network.expired')
  assert.deepEqual(host.snapshot(), before)
  assert.deepEqual(heard, [3])
  assert.equal(ada.cursor, cursor)
  assert.deepEqual(ada.pending(), [])
  assert.equal(receipts, 3)
  host.dispose()
})

test('Rejection is confirmed as the original receipt. A delayed reply must name this recipient, epoch, session and request', async () => {
  const host = compileNetwork(counter()).server('court')
  const ada = replica('Ada')
  const link = remote(ada, async (m) => host.exchange('Ada', m))
  value(await link.join())
  value(await link.send(value(ada.act('buy', 3))))
  const refused = value(ada.act('buy', 3))
  const receipt = value(await link.send(refused))
  code(receipt.result, 'supply.insufficient')
  value(await link.join())
  assert.deepEqual(value(await link.confirm(refused)), receipt)
  for (const patch of [{ peer: 'Bo' }, { sequence: 1 }, { epoch: 2 }, { session: 'other' }]) {
    const other = remote(ada, async (m) => {
      const response = value(host.exchange('Ada', m))
      assert.equal(response.kind, 'confirmation')
      return ok({ ...response, receipt: { ...response.receipt, ...patch } })
    })
    code(await other.confirm(refused), 'network.response')
  }
  const stale = remote(ada, async (m) => {
    const response = host.exchange('Ada', m)
    value(await link.join())
    return response
  })
  code(await stale.confirm(refused), 'network.epoch')
  host.dispose()
})

test('The replay window remains bounded across reconnects for ordinary field inputs', async () => {
  const count = ref('Lift', 'count')
  const spec = network(
    entity('Lift', component('count', 0), when(event('step'), increment('count', 1))),
    replicate(count, clientInput('Ada', 'step')),
  )
  const host = compileNetwork(spec).server('room')
  const a = replica('Ada')
  const client = remote(a, async (m) => host.exchange('Ada', m))
  value(await client.join())
  const sent: Command[] = []
  for (let i = 0; i < 65; i++) {
    const input = value(a.command(count, i))
    sent.push(input)
    value(await client.send(input))
    if (i % 16 === 0) value(await client.join())
    else value(await client.sync())
  }
  code(await client.confirm(sent[0]), 'network.expired')
  for (const i of [1, 16, 63, 64]) {
    const receipt = value(await client.confirm(sent[i]))
    assert.equal(receipt.sequence, i + 1)
    assert.equal(receipt.epoch, sent[i].epoch)
  }
  assert.equal(host.read(count), 65)
  value(await client.leave())
  code(await client.confirm(sent[64]), 'network.disconnected')
  host.dispose()
})
