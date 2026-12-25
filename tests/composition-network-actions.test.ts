import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  component,
  entity,
  event,
  when,
  increment,
  ref,
  payload,
  type Result,
} from '../packages/engine/src/composition'
import { command, compileDomain, domain, sphere, sweep } from '../packages/engine/src/domains'
import {
  clientInput,
  compileNetwork,
  compileNetworkResult,
  grant,
  network,
  remote,
  replica,
  replicate,
  serverOnly,
  type Packet,
  type Message,
} from '../packages/engine/src/network'
import { trading, stock, cash, items, counter } from './network-counter'

function unwrap<T>(result: Result<T>): T {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
function rejected(result: Result<unknown>, code: string) {
  assert.ok(!result.ok)
  assert.equal(result.error.code, code)
  return result.error
}
function join(host: ReturnType<ReturnType<typeof compileNetwork>['server']>, id: string) {
  const client = replica(id)
  const packet = unwrap(host.join(id))
  unwrap(client.accept(packet))
  return { client, packet }
}

test('Server-only inventory uses the same command as the local game without publishing its private event, price or presentation', () => {
  const source = counter()
  for (const data of [source, JSON.parse(JSON.stringify(source)), parse(stringify(source))]) {
    const outputs: string[] = []
    const solo = compileDomain(trading).create()
    const host = compileNetwork(data).server('supply', { onEmit: (o) => outputs.push(o.name) })
    const { client: ada, packet: a } = join(host, 'Ada')
    const { client: bo, packet: b } = join(host, 'Bo')
    assert.deepEqual(ada.actions(), [{ id: 'buy', input: { kind: 'integer', min: 1, max: 3 } }])
    assert.deepEqual(bo.actions(), [])
    assert.doesNotMatch(
      JSON.stringify(a),
      /unitPrice|purchaseItem|emptyStock|remove|supplied|tone|supply\.insufficient/,
    )
    assert.doesNotMatch(JSON.stringify(b), /cash|items|buy|actions|Ada/)
    rejected(ada.command(cash, 1000), 'network.authority')
    rejected(ada.act('remove'), 'network.authority')
    rejected(bo.act('buy'), 'network.authority')
    for (const value of [0, 4, -1, 2.5, Infinity, NaN])
      rejected(ada.act('buy', value), 'network.argument')
    assert.deepEqual(ada.pending(), [])
    const first = unwrap(ada.act('buy', 2))
    assert.equal(first.sequence, 1)
    rejected(host.receive('Bo', first), 'network.authority')
    rejected(host.receive('Ada', { ...first, id: 'remove' }), 'network.authority')
    rejected(host.receive('Ada', { ...first, value: -2 }), 'network.argument')
    rejected(host.receive('Ada', { ...first, value: 1.5 }), 'network.argument')
    rejected(host.receive('Ada', { ...first, entity: 'Counter' }), 'schema.invalid')
    assert.deepEqual(host.snapshot(), solo.run.snapshot())
    const sent = unwrap(host.receive('Ada', first))
    assert.deepEqual(sent.result, { ok: true, value: true })
    assert.deepEqual(unwrap(host.receive('Ada', first)), sent)
    rejected(host.receive('Ada', { ...first, value: 3 }), 'network.conflict')
    unwrap(solo.act('buy', 2))
    assert.deepEqual(host.snapshot(), solo.run.snapshot())
    assert.equal(ada.read(cash), 20)
    unwrap(ada.accept(unwrap(host.frame('Ada', ada.cursor))))
    unwrap(bo.accept(unwrap(host.frame('Bo', bo.cursor))))
    assert.equal(ada.read(cash), 12)
    assert.equal(ada.read(items), 2)
    assert.equal(bo.read(cash), undefined)
    assert.equal(bo.read(stock), 6)
    assert.deepEqual(ada.pending(), [])
    const second = unwrap(ada.act('buy', 3))
    assert.ok(unwrap(host.receive('Ada', second)).result.ok)
    const third = unwrap(ada.act('buy'))
    const receipt = unwrap(host.receive('Ada', third))
    const failure = rejected(receipt.result, 'supply.insufficient')
    assert.deepEqual(failure.context, { committed: false })
    assert.deepEqual(failure.path, [])
    assert.deepEqual(unwrap(host.receive('Ada', third)), receipt)
    assert.equal(host.read(cash), 0)
    assert.equal(host.read(items), 5)
    assert.deepEqual(outputs, ['supplied', 'supplied'])
    const fresh = unwrap(host.join('Ada'))
    unwrap(ada.accept(fresh))
    rejected(host.receive('Ada', first), 'network.epoch')
    assert.equal(ada.read(items), 5)
    assert.equal(ada.processed, 3)
    assert.equal(ada.pending().length, 0)
    ada.disconnect()
    assert.deepEqual(ada.actions(), [])
    solo.run.dispose()
    host.dispose()
  }
})

test('Only declared rejections are exposed. Post-commit failures are cached with no private cause or duplicate effect', async () => {
  for (const delivered of [true, false]) {
    let emitted = 0
    const host = compileNetwork(counter()).server('kiosk', {
      onEmit: () => {
        emitted++
        throw new Error('internal device 6481')
      },
    })
    const a = replica('Ada')
    const session = remote(a, async (message) => host.exchange('Ada', message))
    unwrap(await session.join())
    if (!delivered) unwrap(host.send('emptyStock', 1, 'Counter'))
    const buy = unwrap(a.act('buy'))
    const receipt = unwrap(await session.send(buy))
    const error = rejected(receipt.result, delivered ? 'network.actionFailed' : 'network.actionRejected')
    assert.deepEqual(error.context, { committed: delivered })
    assert.equal(error.kind, delivered ? 'failure' : 'rejection')
    assert.doesNotMatch(
      JSON.stringify(error),
      /internal|6481|Counter|inventory|purchase|unitPrice|cause|message/,
    )
    assert.deepEqual(unwrap(await session.send(buy)), receipt)
    unwrap(await session.sync())
    assert.equal(a.read(cash), delivered ? 16 : 20)
    assert.equal(emitted, delivered ? 1 : 0)
    host.dispose()
  }
})

test('Grants compose explicitly, report the original path and cannot bypass input bounds through field commands', () => {
  const signal = ref('Platform', 'x')
  const scene = domain(
    entity('Platform', component('x', 0), when(event('move'), increment('x', payload()))),
    command('nudge', 'move', 'Platform'),
  )
  const direct = network(scene, replicate(signal, clientInput('Bo', 'move')))
  for (const [bad, code, path] of [
    [network(counter(), grant('Ada', 'missing')), 'network.action', ['grants', 1, 'action']],
    [network(counter(), grant('Ada', 'buy')), 'network.duplicateGrant', ['grants', 1, 'action']],
    [
      network(counter(), grant('Bo', 'buy', 'a', 'a')),
      'network.duplicateRejection',
      ['grants', 1, 'rejections', 1],
    ],
    [
      network(direct, grant('Ada', 'nudge')),
      'network.actionConflict',
      ['fields', 0, 'authority', 'event'],
    ],
  ] as const) {
    const error = rejected(compileNetworkResult(bad), code)
    assert.deepEqual(error.path, path)
    assert.equal(error.phase, 'compile')
  }
  const ungranted = compileNetwork(network(trading, replicate(stock, serverOnly()))).server('quiet')
  const { client, packet } = join(ungranted, 'Ada')
  assert.doesNotMatch(JSON.stringify(packet), /buy|actions|purchaseItem/)
  rejected(client.act('buy', 1), 'network.authority')
  ungranted.dispose()
})

test('Field prediction and server-only sweeps share one ordered delivery window, including resume and missed deltas', () => {
  const x = ref('Trolley', 'x')
  const volume = ref('Box', 'volume')
  const spec = network(
    entity('Trolley', component('x', 1), when(event('move'), increment('x', payload()))),
    entity('Box', component('volume', 0), when(event('tag'), increment('volume', payload()))),
    sphere('Box', [x, 0, 4], 0.5),
    sweep('ping', 'tag', { from: [0, 0, 0], to: [0, 0, 5], value: 3 }),
    grant('Ada', 'ping', 'physics.miss'),
    replicate(x, clientInput('Ada', 'move')),
    replicate(volume, serverOnly()),
  )
  const plan = compileNetwork(spec)
  const host = plan.server('scene')
  const { client } = join(host, 'Ada')
  rejected(client.act('ping', 3), 'network.argument')
  const miss = unwrap(client.act('ping'))
  const shift = unwrap(client.command(x, -1, 2))
  const hit = unwrap(client.act('ping'))
  assert.deepEqual(client.pending(), [miss, shift, hit])
  rejected(host.receive('Ada', shift), 'network.order')
  rejected(unwrap(host.receive('Ada', miss)).result, 'physics.miss')
  const wrong: Message = { ...shift, sequence: miss.sequence }
  rejected(host.exchange('Ada', wrong), 'network.conflict')
  unwrap(host.receive('Ada', shift))
  const delayed = unwrap(host.frame('Ada', client.cursor))
  assert.ok(unwrap(host.receive('Ada', hit)).result.ok)
  const latest = unwrap(host.frame('Ada', client.cursor))
  assert.equal(latest.kind, 'snapshot')
  assert.deepEqual(unwrap(client.accept(latest)).corrections, [
    { field: 'Trolley.x', predicted: 2, actual: 0 },
  ])
  assert.equal(unwrap(client.accept(delayed)).applied, false)
  assert.equal(client.pending().length, 0)
  assert.equal(client.read(volume), 3)
  const resume = unwrap(plan.resume('scene2', host.snapshot()))
  const next = join(resume, 'Ada').client
  assert.deepEqual(next.actions(), [{ id: 'ping' }])
  rejected(resume.receive('Ada', hit), 'network.epoch')
  assert.ok(unwrap(resume.receive('Ada', unwrap(next.act('ping')))).result.ok)
  assert.equal(resume.read(volume), 6)
  resume.dispose()
  host.dispose()
})

test('Invalid action catalogs cannot replace current rights, clear pending input or move a frame cursor', () => {
  const host = compileNetwork(counter()).server('frame')
  const { client, packet } = join(host, 'Ada')
  assert.equal(packet.kind, 'snapshot')
  const before = client.actions()
  const pending = unwrap(client.act('buy'))
  const frame: Packet = { ...packet, cursor: 2, processed: 1, fields: [] }
  for (const actions of [
    [...before, ...before],
    [{ id: 'buy', input: { kind: 'integer', min: 8, max: 2 } }],
  ]) {
    rejected(client.accept({ ...frame, actions }), 'network.action')
    assert.deepEqual(client.pending(), [pending])
    assert.deepEqual(client.actions(), before)
    assert.equal(client.read(cash), 20)
    assert.equal(client.cursor, 1)
  }
  host.dispose()
})
