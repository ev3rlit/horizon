import assert from 'node:assert/strict'
import test from 'node:test'
import { emit, entity, event, ref, when, type Result } from '../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  gameplay,
} from '../packages/engine/src/gameplay/index.js'
import { command, domain } from '../packages/engine/src/domains/index.js'
import {
  clientInput,
  compileNetwork,
  compileNetworkResult,
  grant,
  network,
  replicate,
  serverOnly,
  visibleTo,
} from '../packages/engine/src/network/index.js'
import { memoryStore } from '../packages/engine/src/persistence/index.js'
const ok = <T>(result: Result<T>) => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const fuel = ref('Kiln', 'fuel'),
  pots = ref('Kiln', 'pots')
const kiln = gameplay({
  definitions: [
    attributeSet(
      'Clay',
      { id: 'Fuel', base: 4, min: 0 },
      { id: 'Vases', base: 0 },
      { id: 'TradeSecret', base: 170 },
    ),
    contribution('Finish', 'Vases', 1),
    cast(
      'Fire',
      { triggers: [{ kind: 'GameplayEvent', tag: 'Batch' }], costs: [{ attribute: 'Fuel', amount: 3 }] },
      { op: 'commit', key: 'Load' },
      { op: 'wait', until: { mode: 'any', conditions: [{ kind: 'delay', seconds: 1 }] } },
      { op: 'apply', effect: 'Finish' },
    ),
  ],
  actors: [{ id: 'Shop', attributes: ['Clay'], grants: ['Fire'] }],
  inputs: [{ entity: 'Lever', output: 'pulled', actor: 'Shop', event: 'Batch' }],
  samples: [
    { signal: fuel, actor: 'Shop', attribute: 'Fuel' },
    { signal: pots, actor: 'Shop', attribute: 'Vases' },
  ],
})
const shop = domain(
  entity('Lever', when(event('pull'), emit('pulled', 1))),
  command('turn', 'pull', 'Lever'),
  kiln,
)
const document = network(
  shop,
  replicate(fuel, serverOnly(), visibleTo('Owner')),
  replicate(pots, serverOnly()),
  grant('Owner', 'turn'),
)
const options = { processors: [AbilityRuntime.processor()] }
const join = { kind: 'join', version: 1 }
test('only explicitly declared, server-owned processor fields are reachable and observable', () => {
  const missing = compileNetworkResult(document)
  assert.ok(!missing.ok && missing.error.code === 'processor.missing')
  const invalid = compileNetworkResult(
    network(shop, replicate(fuel, clientInput('Owner', 'pull'))),
    options,
  )
  assert.ok(!invalid.ok && invalid.error.code === 'network.readonly')
  const secret = compileNetworkResult(
    network(shop, replicate(ref('Kiln', 'TradeSecret'), serverOnly())),
    options,
  )
  assert.ok(!secret.ok && secret.error.code === 'network.signal')
  const plan = compileNetwork(document, options)
  const server = plan.server('alpha')
  const viewer = ok(server.join('Viewer')),
    owner = ok(server.join('Owner'))
  assert.deepEqual(
    viewer.fields.map((x) => x.field),
    ['Kiln.pots'],
  )
  assert.doesNotMatch(JSON.stringify(viewer), /fuel|TradeSecret|Load|Finish|receipts|actors|turn/)
  assert.equal(owner.fields.length, 2)
  const act = { kind: 'act', version: 1, session: 'alpha', epoch: owner.epoch, sequence: 1, id: 'turn' }
  assert.equal(server.receive('Viewer', act).ok, false)
  assert.equal(
    server.receive('Owner', {
      version: 1,
      session: 'alpha',
      epoch: owner.epoch,
      sequence: 1,
      kind: 'command',
      field: 'Kiln.fuel',
      value: 10,
    }).ok,
    false,
  )
  const receipt = ok(server.receive('Owner', act))
  assert.deepEqual(ok(server.receive('Owner', act)), receipt)
  assert.equal(server.read(fuel), 1)
  assert.equal(server.read(pots), 0)
  assert.equal(ok(server.frame('Viewer', viewer.cursor)).fields.length, 0)
  assert.equal(server.receive('Owner', { ...act, sequence: 3 }).ok, false)
  ok(server.advanceTo(0.7))
  const saved = JSON.parse(JSON.stringify(server.snapshot()))
  server.dispose()
  const next = ok(plan.resume('beta', saved))
  ok(next.join('Owner'))
  assert.equal(next.receive('Owner', act).ok, false)
  ok(next.advanceTo(1))
  assert.equal(next.read(pots), 1)
  assert.equal(next.read(fuel), 1)
  const frame = ok(next.join('Viewer'))
  assert.deepEqual(
    frame.fields.map((f) => [f.field, f.value]),
    [['Kiln.pots', 1]],
  )
  ok(next.send('pull'))
  ok(next.advanceTo(4))
  assert.equal(next.read(fuel), 1)
  assert.equal(next.read(pots), 1)
  next.dispose()
})
test('a durable room resumes a pending batch without leaking its payment history', async () => {
  const plan = compileNetwork(document, options)
  const rooms = plan.rooms(memoryStore())
  const room = ok(await rooms.create('kiln'))
  const hello = ok(await room.exchange('Owner', join))
  assert.equal(hello.kind, 'snapshot')
  if (hello.kind !== 'snapshot') return
  const act = {
    kind: 'act',
    version: 1,
    session: hello.session,
    epoch: hello.epoch,
    sequence: 1,
    id: 'turn',
  }
  ok(await room.exchange('Owner', act))
  ok(await room.advanceTo(0.8))
  assert.equal(room.read(fuel), 1)
  await room.close()
  const resumed = ok(await rooms.resume('kiln'))
  ok(await resumed.advanceTo(1.2))
  const frame = ok(await resumed.exchange('Visitor', join))
  assert.doesNotMatch(JSON.stringify(frame), /Fuel|fuel|TradeSecret|Load|Finish|receipts|actors/)
  assert.equal(resumed.read(pots), 1)
  assert.equal(resumed.read(fuel), 1)
  await resumed.close()
})
