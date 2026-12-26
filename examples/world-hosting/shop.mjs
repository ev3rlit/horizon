// npm run build:core && node examples/world-hosting/shop.mjs
import assert from 'node:assert/strict'
import { random, runtime, world } from 'everlight-engine'
import * as rules from 'everlight-engine/composition'
import { domain } from 'everlight-engine/domains'
import * as net from 'everlight-engine/network'
import { compileHosting, roomFragment, spectatorView } from 'everlight-engine/hosting'

function value(result) {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}

const cost = rules.multiply(rules.ref('unitPrice'), rules.payload())
const shop = domain(
  rules.entity(
    'Counter',
    rules.component('stock', 8),
    rules.component('cash', 20),
    rules.component('items', 0),
    rules.component('unitPrice', 4),
    rules.when(
      rules.event('purchaseItem'),
      rules.atomic(
        rules.sequence(
          rules.ensure(rules.atLeast(rules.payload(), 1), 'shop.quantity'),
          rules.ensure(rules.atLeast(rules.ref('stock'), rules.payload()), 'shop.stock'),
          rules.ensure(rules.atLeast(rules.ref('cash'), cost), 'shop.funds'),
          rules.increment('stock', rules.multiply(-1, rules.payload())),
          rules.increment('cash', rules.multiply(-1, cost)),
          rules.increment('items', rules.payload()),
        ),
      ),
    ),
  ),
)
const stock = rules.ref('Counter', 'stock')
const cash = rules.ref('Counter', 'cash')
const policy = net.network(
  shop,
  net.replicationContract('shop.preview', 1, net.localOnly(rules.ref('Counter', 'unitPrice'))),
  net.replicate(stock, net.serverOnly()),
  net.replicate(cash, net.serverOnly(), net.visibleTo('Ada')),
  net.replicate(rules.ref('Counter', 'items'), net.serverOnly(), net.visibleTo('Ada')),
)
const project = {
  version: 1,
  definitions: [{ id: 'Store', game: policy.game, clock: { source: 'manual', hz: 120 } }],
}
const rooms = roomFragment('counter', {
  version: 1,
  rooms: [
    {
      id: 'shop',
      world: 'Store',
      owner: 'worldRuntime',
      driver: { kind: 'manual', source: 'manual' },
      publish: { replication: 'store-v1', after: 'step' },
      recovery: 'volatile',
    },
  ],
})
const plan = value(compileHosting(rooms, project, { 'store-v1': policy }))

function display(connection, after = spectatorView(connection).after) {
  const frame = value(connection.poll(after))
  assert.ok(value(spectatorView(connection).accept(frame)))
  const { peer, kind, fields } = frame.packet
  console.log(
    frame.point.roomId,
    peer,
    kind,
    Object.fromEntries(fields.map(({ field, value }) => [field, value])),
  )
  return kind
}

// Closing a room created with open also closes its session.
const opened = value(plan.open('shop', 'morning', { seed: 71 }))
try {
  display(value(opened.room.watch('window', 'Bo')))
} finally {
  value(opened.room.close())
}

// A running store lends its state to a room. Only the owner can post and step.
const session = runtime.run(runtime.from(project, world.instance('counter', 'Store', random.seed(71))))
try {
  const owner = runtime.host(session)
  const [handle] = owner.list()
  const room = value(plan.attach('shop', 'evening', session, handle))
  try {
    const ada = value(room.watch('left', 'Ada'))
    const bo = value(room.watch('right', 'Bo'))
    display(ada)
    display(bo)
    owner.post(handle, 'purchaseItem', 2, owner.entity(handle, 'Counter'))
    owner.step(handle)
    display(ada)
    display(bo)
    assert.equal(spectatorView(ada).read(cash), 12)

    // A lost baseline forces a snapshot. A role change also clears the old replica.
    assert.equal(display(ada, { ...spectatorView(ada).after, cursor: 999 }), 'snapshot')
    const guest = value(room.watch('left', 'Bo'))
    assert.equal(spectatorView(ada).read(cash), undefined)
    assert.equal(display(guest), 'snapshot')
    assert.equal(spectatorView(guest).read(cash), undefined)
  } finally {
    value(room.close())
  }
  owner.step(handle)
  console.log('After detach, owner still sees stock', owner.read(handle, stock))
} finally {
  runtime.close(session)
}
