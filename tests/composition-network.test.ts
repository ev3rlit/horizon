import test from 'node:test'
import assert from 'node:assert/strict'
import {
  entity,
  component,
  when,
  event,
  increment,
  set,
  payload,
  ref,
  seconds,
  bounds,
  sequence,
  atomic,
  ensure,
  above,
  emit,
  game,
  type Result,
} from '../packages/engine/src/composition'
import {
  network,
  replicate,
  serverOnly,
  clientInput,
  visibleTo,
  linear,
  quantize,
  hz,
  compileNetwork,
  compileNetworkResult,
  replica,
  type Packet,
} from '../packages/engine/src/network'

function value<T>(outcome: Result<T>): T {
  assert.ok(outcome.ok, JSON.stringify(outcome))
  return outcome.value
}
const x = ref('Probe', 'x'),
  y = ref('Probe', 'y'),
  charge = ref('Probe', 'charge')
const body = entity(
  'Probe',
  component('x', 0),
  component('y', 2),
  component('charge', 10, bounds(0, 20)),
  component('privateSeed', 987654),
  when(event('position'), set('x', payload())),
  when(event('shift'), set('y', payload())),
  when(
    event('spend'),
    atomic(
      sequence(
        ensure(above(ref('charge'), 0), 'cell.depleted'),
        increment('charge', payload()),
        emit('debit'),
      ),
    ),
  ),
)
const motion = network(
  body,
  replicate(x, serverOnly(), linear(), hz(20), quantize(0.01)),
  replicate(y, serverOnly()),
)
const program = network(motion, replicate(charge, clientInput('Ada', 'spend'), visibleTo('Ada')))
const compile = () => compileNetwork(JSON.parse(JSON.stringify(program)))
test('Two headless replicas converge after delayed, dropped, reordered and repeated packets without gameplay or renderer', () => {
  const plan = compileNetwork(motion)
  const host = plan.server('room')
  const a = replica('Ada'),
    b = replica('Bo')
  for (const c of [a, b]) value(c.accept(value(host.join(c.id))))
  assert.equal(a.read(x), 0)
  assert.equal(a.read(y), 2)
  const denied = a.command(x, 99)
  assert.equal(!denied.ok && denied.error.code, 'network.authority')
  const forged = host.receive('Ada', {
    kind: 'command',
    version: 1,
    session: 'room',
    epoch: 1,
    sequence: 1,
    field: 'Probe.x',
    value: 99,
  })
  assert.equal(!forged.ok && forged.error.code, 'network.authority')
  assert.equal(host.read(x), 0)
  function move(t: number, dx: number) {
    value(host.advanceTo(t))
    value(host.send('position', dx, 'Probe'))
  }
  move(0.02, 1)
  const slow = value(host.frame('Bo', b.cursor))
  assert.equal(slow.kind, 'delta')
  assert.equal(slow.fields.length, 0, 'publication rate is 20 Hz')
  move(0.05, 5.002)
  const dropped = value(host.frame('Ada', a.cursor))
  const delayed = value(host.frame('Bo', slow.cursor))
  assert.equal(dropped.fields.length, 1)
  const missing = b.accept(delayed)
  assert.equal(!missing.ok && missing.error.code, 'network.baseline')
  assert.equal(b.read(x), 0)
  value(b.accept(slow))
  value(b.accept(delayed))
  assert.equal(b.read(x), 5)
  assert.equal(b.sample(x, seconds(0.025)), 2.5)
  move(0.1, 10.006)
  const recovered = value(host.frame('Ada', a.cursor))
  assert.equal(recovered.kind, 'snapshot')
  value(a.accept(recovered))
  const latest = value(host.frame('Bo', b.cursor))
  value(b.accept(latest))
  assert.equal(a.tick, 100000)
  assert.equal(a.tick, b.tick)
  assert.equal(a.read(x), 10.01)
  assert.equal(b.read(x), a.read(x))
  assert.equal(value(a.accept(dropped)).applied, false)
  assert.equal(value(b.accept(latest)).applied, false)
  assert.equal(a.read(x), 10.01)
  assert.equal(host.read(x), 10.006, 'wire precision is not authoritative precision')
  host.dispose()
  assert.equal(host.frame('Ada').ok, false)
})
test('Private projections never leak hidden fields. A lost response does not apply a command twice. Reconnect corrects predictions', () => {
  const events: string[] = []
  const host = compile().server('room', { onEmit: (output) => events.push(output.name) })
  const a = replica('Ada'),
    b = replica('Bo')
  value(a.accept(value(host.join(a.id))))
  const initial = value(host.join(b.id))
  assert.doesNotMatch(JSON.stringify(initial), /charge|spend|privateSeed|987654|Ada/)
  value(b.accept(initial))
  assert.equal(b.read(charge), undefined)
  const cmd = value(a.command(charge, -7, 1))
  assert.equal(a.read(charge), 1)
  assert.equal(a.authoritative(charge), 10)
  const stolen = host.receive('Bo', cmd)
  assert.equal(!stolen.ok && stolen.error.code, 'network.authority')
  const receipt = value(host.receive('Ada', cmd))
  assert.ok(receipt.result.ok)
  assert.deepEqual(host.receive('Ada', cmd), { ok: true, value: receipt })
  assert.equal(host.read(charge), 3)
  const conflict = host.receive('Ada', { ...cmd, value: -8 })
  assert.equal(!conflict.ok && conflict.error.code, 'network.conflict')
  const ahead = host.receive('Ada', { ...cmd, sequence: 3 })
  assert.equal(!ahead.ok && ahead.error.code, 'network.order')
  const correction = value(a.accept(value(host.frame(a.id, a.cursor))))
  assert.deepEqual(correction.corrections, [{ field: 'Probe.charge', predicted: 1, actual: 3 }])
  assert.equal(a.read(charge), 3)
  const second = value(a.command(charge, -3, 0))
  value(host.receive(a.id, second))
  const old = value(host.frame(a.id, a.cursor))
  host.leave(a.id)
  assert.equal(host.receive(a.id, second).ok, false)
  value(a.accept(value(host.join(a.id))))
  assert.equal(a.read(charge), 0)
  assert.equal(a.accept(old).ok, false)
  const stale = host.receive('Ada', second)
  assert.equal(!stale.ok && stale.error.code, 'network.epoch')
  const third = value(a.command(charge, -1, -1))
  assert.equal(third.sequence, 3)
  const rejected = value(host.receive('Ada', third))
  assert.equal(!rejected.result.ok && rejected.result.error.code, 'cell.depleted')
  assert.deepEqual(value(host.receive('Ada', third)), rejected)
  value(a.accept(value(host.frame(a.id, a.cursor))))
  assert.equal(a.read(charge), 0)
  assert.deepEqual(events, ['debit', 'debit'])
  host.dispose()
})
test('Conflicting policies and undeclared writes fail compilation at the original field', () => {
  const wrong = entity(
    'Door',
    component('a', 0),
    component('b', 0),
    when(event('open'), set('a', 1), set('b', 1)),
  )
  for (const [source, code, path] of [
    [network(motion, replicate(x, serverOnly())), 'network.duplicate', ['fields', 2, 'signal']],
    [
      network(motion, replicate(ref('Missing', 'x'), serverOnly())),
      'network.signal',
      ['fields', 2, 'signal'],
    ],
    [
      network(motion, replicate(charge, clientInput('Ada', 'missing'))),
      'network.event',
      ['fields', 2, 'authority', 'event'],
    ],
    [
      network(motion, replicate(charge, clientInput('Ada', 'spend'), visibleTo('Bo'))),
      'network.scope',
      ['fields', 2, 'policies', 0],
    ],
    [
      network(game(wrong), replicate(ref('Door', 'a'), clientInput('Ada', 'open'))),
      'network.write',
      ['fields', 0, 'authority'],
    ],
    [
      network(body, replicate(x, serverOnly(), hz(20), hz(60))),
      'network.policy',
      ['fields', 0, 'policies', 1],
    ],
  ] as const) {
    const result = compileNetworkResult(source)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path, path)
  }
})
test('A malformed or misaddressed frame is rejected before changing any client value or cursor', () => {
  const host = compile().server('room')
  const a = replica('Ada')
  const initial = value(host.join(a.id))
  value(a.accept(initial))
  value(host.send('shift', 4, 'Probe'))
  const patch = value(host.frame(a.id, a.cursor))
  assert.equal(patch.kind, 'delta')
  const before = a.cursor
  for (const packet of [
    { ...patch, peer: 'Bo' },
    { ...patch, fields: [...patch.fields, ...patch.fields] },
    { ...patch, fields: [...patch.fields, { field: 'unknown.x', value: 1 }] },
    { ...patch, tick: -1 },
    { ...patch, session: 'other' },
  ]) {
    assert.equal(a.accept(packet).ok, false)
    assert.equal(a.cursor, before)
    assert.equal(a.read(y), 2)
  }
  value(a.accept(patch))
  assert.equal(a.read(y), 4)
  const hidden = value(host.join('Bo'))
  assert.equal(a.accept(hidden as Packet).ok, false)
  host.dispose()
})

test('An idle offline world never opens a link, input receipts expire without reopening the write window', () => {
  const original = globalThis.fetch
  let opened = 0
  globalThis.fetch = () => {
    opened++
    throw Error('unexpected transport')
  }
  try {
    const host = compile().server('offline')
    for (let i = 1; i <= 240; i++) value(host.advanceTo(i / 60))
    const a = replica('Ada')
    value(a.accept(value(host.join(a.id))))
    let first
    for (let i = 1; i <= 67; i++) {
      const cmd = value(a.command(charge, 0.1))
      first ??= cmd
      assert.ok(value(host.receive(a.id, cmd)).result.ok)
      value(a.accept(value(host.frame(a.id, a.cursor))))
    }
    const before = host.read(charge)
    const stale = host.receive(a.id, first)
    assert.equal(!stale.ok && stale.error.code, 'network.expired')
    assert.equal(host.read(charge), before)
    assert.equal(a.processed, 67)
    assert.equal(opened, 0)
    host.dispose()
  } finally {
    globalThis.fetch = original
  }
})
test('A late frame may supersede pending predictions but cannot overwrite fresh input', () => {
  const host = compile().server('prediction')
  const a = replica('Ada')
  value(a.accept(value(host.join(a.id))))
  const left = value(a.command(charge, -2, 7))
  const right = value(a.command(charge, -3, 4))
  value(host.receive(a.id, left))
  const partial = value(host.frame(a.id, a.cursor))
  value(a.accept(partial))
  assert.equal(a.authoritative(charge), 8)
  assert.equal(a.read(charge), 4)
  assert.deepEqual(a.pending(), [right])
  value(host.receive(a.id, right))
  value(a.accept(value(host.frame(a.id, a.cursor))))
  assert.equal(a.read(charge), 5)
  assert.equal(value(a.accept(partial)).applied, false)
  assert.equal(a.read(charge), 5)
  host.dispose()
})
test('A game callback cannot consume a client sequence while an authoritative timer is advancing', () => {
  const timed = network(
    entity(
      'Gate',
      component('n', 0),
      when(event('inc'), increment('n', 1)),
      when(event('alarm'), emit('bell')),
    ),
    replicate(ref('Gate', 'n'), clientInput('Ada', 'inc')),
  )
  const a = replica('Ada')
  let observed = ''
  function deliver() {
    const result = host.receive(a.id, cmd)
    observed = result.ok ? 'unexpected' : result.error.code
  }
  const host = compileNetwork(timed).server('room', {
    inputs: [{ at: 1, event: 'alarm' }],
    onEmit: deliver,
  })
  value(a.accept(value(host.join(a.id))))
  const cmd = value(a.command(ref('Gate', 'n'), 1))
  value(host.advanceTo(1))
  assert.equal(observed, 'network.busy')
  assert.equal(value(host.receive(a.id, cmd)).result.ok, true)
  assert.equal(host.read(ref('Gate', 'n')), 1)
  host.dispose()
})
