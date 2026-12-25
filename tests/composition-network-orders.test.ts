import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  field,
  game,
  integerInput,
  numberInput,
  type EventValue,
  type Result,
} from '../packages/engine/src/composition'
import {
  acceptsArgument,
  command,
  compileDomain,
  compileDomainResult,
  domain,
  recordInput,
  sphere,
} from '../packages/engine/src/domains'
import { behavior, perform, compileBehavior, compileBehaviorResult } from '../packages/engine/src/ai'
import { memoryStore } from '../packages/engine/src/persistence'
import { compileNetwork, inspectRoom, replica, remote } from '../packages/engine/src/network'
import { grid, meters, streaming, chunk, compileStreaming } from '../packages/engine/src/streaming'
import { balance, shipments, shop, standard, options, market, orders, approach } from './network-order'

function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
const order = { quantity: 3, freight: 2.5 }
const bad: EventValue[] = [
  1,
  {},
  { quantity: 2 },
  { ...order, quantity: 2.5 },
  { ...order, quantity: 5 },
  { ...order, freight: 9 },
  { ...order, unitCost: 1 },
  { ...order, tax: 0 },
]
test('Local play, overlap, active streaming, AI and fixed commands share defaults and an exact public subset', async () => {
  const plan = compileDomain(market)
  const manual = plan.create()
  for (const item of bad) {
    assert.equal(acceptsArgument(options, item), false)
    const error = problem(manual.act('buy', item), 'domain.argument')
    assert.equal(error.context.committed, false)
  }
  assert.equal(manual.run.read(balance), 50)
  assert.equal(value(manual.act('buy', order)).outputs[0].value, 23.5)
  const ai = plan.create()
  const result = value(
    compileBehavior(behavior('Shop', perform('buy', order)), plan)
      .connect(ai.run)
      .step(),
  )
  assert.deepEqual(result.attempts[0].value, order)
  assert.deepEqual(ai.run.snapshot(), manual.run.snapshot())
  const fault = problem(
    compileBehaviorResult(behavior('Shop', perform('buy', { ...order, quantity: 6 })), plan),
    'behavior.argument',
  )
  assert.deepEqual(fault.path, ['root', 'value', 'quantity'])
  const aim = plan.create()
  assert.equal(value(aim.act('approach', order)).contact?.entity, 'Shop')
  assert.deepEqual(aim.run.snapshot(), manual.run.snapshot())
  assert.equal(value(aim.act('orderOne')).outputs[0].value, 7)
  problem(aim.act('orderOne', order), 'domain.argument')
  assert.equal(value(aim.act('buy')).outputs[0].value, 7)
  assert.equal(aim.run.read(balance), 12.5)
  const cells = compileStreaming(
    streaming('Ports', grid(meters(10)), chunk('port', 0, 0, game(shop), sphere('Shop', [3, 0, 1], 1))),
  ).open(memoryStore())
  value(await cells.focus(0, 0))
  problem(cells.act(approach, { ...order, unitCost: 2 }), 'domain.argument')
  assert.equal(value(cells.act(approach, order)).chunk, 'port')
  assert.deepEqual(value(value(cells.get('port')).snapshot()), manual.run.snapshot())
  value(await cells.suspend())
})

test('Every field must exist and every value the command accepts must fit the event before play', () => {
  const restricted = (n: number) => recordInput(field('quantity', integerInput(1, n)))
  const quantity = field('quantity', integerInput(1, 4))
  for (const [defaults, input, code, tail] of [
    [standard, recordInput(quantity, quantity), 'domain.duplicateField', ['input', 'fields', 1, 'id']],
    [
      standard,
      recordInput(field('cost', integerInput(1, 2))),
      'domain.inputField',
      ['input', 'fields', 0, 'id'],
    ],
    [standard, restricted(0), 'domain.inputRange', ['input', 'fields', 0, 'input']],
    [standard, restricted(16), 'domain.inputRange', ['input', 'fields', 0, 'input']],
    [
      standard,
      recordInput(field('quantity', numberInput(1, 2))),
      'domain.inputRange',
      ['input', 'fields', 0, 'input'],
    ],
    [{ ...standard, quantity: 6 }, options, 'domain.argument', ['value', 'quantity']],
    [{ quantity: 1, freight: 0 }, options, 'domain.payload', ['value', 'unitCost']],
    [{ ...standard, discount: 2 }, options, 'domain.payload', ['value', 'discount']],
    [standard, integerInput(0, 2), 'domain.payload', ['input']],
    [1, options, 'domain.payload', ['value']],
  ] as const) {
    const failed = problem(
      compileDomainResult(domain(shop, command('buy', 'orderSigned', 'Shop', defaults, input))),
      code,
    )
    assert.deepEqual(failed.path, ['commands', 0, ...tail])
  }
  const restrictedFreight = recordInput(field('freight', integerInput(0, 4)))
  const plan = compileDomain(
    domain(shop, command('buy', 'orderSigned', 'Shop', standard, restrictedFreight)),
  )
  const local = plan.create()
  assert.equal(value(local.act('buy', { freight: 1 })).outputs[0].value, 8)
  problem(local.act('buy', { freight: 1.5 }), 'domain.argument')
})

test('JSON and YAML expose only selectable action fields. Reordered keys recover the receipt, changed content conflicts', () => {
  for (const source of [orders(), JSON.parse(JSON.stringify(orders())), parse(stringify(orders()))]) {
    const host = compileNetwork(source).server('store')
    const ada = replica('Ada'),
      bo = replica('Bo')
    const packet = value(host.join('Ada'))
    value(ada.accept(packet))
    value(bo.accept(value(host.join('Bo'))))
    assert.deepEqual(ada.actions(), [{ id: 'buy', input: options }, { id: 'orderOne' }])
    assert.doesNotMatch(JSON.stringify(packet), /unitCost|orderSigned|billed|approach|market.funds/)
    for (const item of bad) problem(ada.act('buy', item), 'network.argument')
    problem(ada.act('orderOne', order), 'network.argument')
    problem(bo.act('buy', order), 'network.authority')
    assert.equal(ada.pending().length, 0)
    const editing = { ...order }
    const request = value(ada.act('buy', editing))
    editing.quantity = 4
    assert.deepEqual(request.value, order)
    for (const item of bad) problem(host.receive('Ada', { ...request, value: item }), 'network.argument')
    const accepted = value(host.receive('Ada', request))
    assert.deepEqual(
      value(host.receive('Ada', { ...request, value: { freight: 2.5, quantity: 3 } })),
      accepted,
    )
    problem(host.receive('Ada', { ...request, value: { ...order, quantity: 2 } }), 'network.conflict')
    value(ada.accept(value(host.frame('Ada', ada.cursor))))
    assert.equal(ada.read(balance), 26.5)
    assert.equal(host.read(shipments), 1)
    const hit = value(bo.act('approach', order))
    assert.ok(value(host.receive('Bo', hit)).result.ok)
    assert.equal(host.read(balance), 3)
    const third = value(ada.act('orderOne'))
    const denied = value(host.receive('Ada', third))
    problem(denied.result, 'network.actionRejected')
    const publicDenial = value(host.receive('Ada', value(ada.act('buy', order))))
    problem(publicDenial.result, 'market.funds')
    assert.equal(host.read(shipments), 2)
    assert.equal(host.read(balance), 3)
    host.dispose()
  }
})

test('Reading invalid input and a malformed peer catalog cannot invoke accessors or publish partial state', () => {
  const forged = structuredClone(options)
  forged.fields.push(forged.fields[0])
  const host = compileNetwork(orders()).server('store')
  const packet = value(host.join('Ada'))
  const actor = replica('Ada')
  for (const input of [forged, recordInput(field('quantity', integerInput(8, 1)))])
    problem(actor.accept({ ...packet, actions: [{ id: 'buy', input }] }), 'network.action')
  assert.equal(actor.read(balance), undefined)
  value(actor.accept(packet))
  let reads = 0
  const source = {
    quantity: 2,
    get freight() {
      reads++
      return 2
    },
  }
  problem(actor.act('buy', source), 'network.argument')
  problem(compileDomain(market).create().act('buy', source), 'domain.argument')
  assert.equal(reads, 0)
  const req = value(actor.act('buy', order))
  assert.equal(req.sequence, 1)
  host.dispose()
})

test('Public fields survive a durable room change and receipt lookup. A forged archived override prevents restore', async () => {
  const db = memoryStore()
  const rooms = compileNetwork(orders()).rooms(db)
  const room = value(await rooms.create('dock'))
  const user = replica('Ada')
  const link = remote(user, (m) => room.exchange('Ada', m))
  value(await link.join())
  const request = value(user.act('buy', order))
  const receipt = value(await link.send(request))
  const archive = structuredClone(room.archive())
  assert.deepEqual(archive.history[0].deliveries[0].command.value, order)
  value(inspectRoom(archive))
  archive.history[0].deliveries[0].command.value = { ...order, unitCost: 1 }
  problem(inspectRoom(archive), 'network.invalidRoom')
  await room.close()
  const source = orders()
  source.commands![0].value = { unitCost: 7, freight: 0, quantity: 1 }
  const restored = value(await compileNetwork(source).rooms(db).resume('dock'))
  const client = replica('Ada')
  const view = remote(client, (m) => restored.exchange('Ada', m))
  value(await view.join())
  assert.deepEqual(
    value(await view.confirm({ ...request, value: { freight: 2.5, quantity: 3 } })),
    receipt,
  )
  problem(await view.confirm({ ...request, value: { ...order, quantity: 4 } }), 'network.conflict')
  assert.equal(restored.outbox().length, 1)
  assert.equal(restored.read(balance), 26.5)
  assert.equal(restored.revision, 3)
  await restored.close()
})

test('A hand-built transport message is inspected before its payload can execute getters', async () => {
  const client = replica('Ada')
  const host = compileNetwork(orders()).server('channel')
  let writes = 0,
    reads = 0
  const link = remote(client, async (m) => {
    if (m.kind === 'act') writes++
    return host.exchange('Ada', m)
  })
  value(await link.join())
  const request = value(client.act('buy', order))
  const injected = {
    quantity: 2,
    get freight() {
      reads++
      return 1
    },
  }
  const refused = await link.send({ ...request, value: injected })
  assert.equal(reads, 0)
  assert.equal(writes, 0)
  problem(refused, 'declaration.value')
  assert.equal(host.read(balance), 50)
  host.dispose()
})
