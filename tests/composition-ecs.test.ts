import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  entity,
  game,
  component,
  derive,
  relation,
  related,
  ref,
  rule,
  when,
  event,
  matching,
  system,
  every,
  at,
  increment,
  seconds,
  emit,
  boost,
  wait,
  sequence,
  parallel,
  after,
  compose,
  cue,
  chance,
  P,
  fail,
  recover,
  onError,
  spawn,
  despawn,
  attach,
  detach,
  connect,
  disconnect,
  dynamic,
  changes,
  changeSchema,
  type Output,
  type Decision,
} from '../packages/engine/src/composition'

const battery = (id: string) =>
  entity(id, component('charge', 2), when(event('supply'), increment('charge', 5)))
const post = (id: string) =>
  entity(
    id,
    component('ticks', 0),
    component('height', 2),
    rule('start', when(at(seconds(0)), emit('start'))),
    rule('tick', when(every(seconds(1)), increment('ticks', 1))),
    when(event('raise'), boost('height', 10, seconds(2))),
    when(
      event('light'),
      recover(
        sequence(parallel(after(seconds(1), emit('early')), wait(seconds(2))), fail('power.off')),
        onError('power.off', sequence(increment('height', 1), emit('backup', ref('height')))),
      ),
    ),
    when(event('sample'), chance(P(0.45), emit('bright'))),
  )
const recharge = dynamic(
  system('Supply', matching('supply'), when(every(seconds(0.5)), increment('supply', 1))),
)
const plan = compileGame(game(post('North'), battery('Generator'), recharge))
const charge = ref('Generator', 'charge')

test('A batch moves rows between archetypes and retains live values, read handles, timers and subscriptions', () => {
  const out: Output[] = [],
    seen: number[] = []
  const sim = plan.create({ onEmit: (o) => out.push(o) })
  const level = sim.reader(charge)
  const off = sim.subscribe(charge, (v) => seen.push(v))
  sim.send('supply')
  sim.send('raise')
  sim.send('light')
  sim.advanceTo(0.75)
  const batch = changes(
    spawn(post('South')),
    compose(attach('North', component('supply', 5)), attach('South', component('supply', 4))),
  )
  assert.deepEqual(changeSchema.parse(JSON.parse(JSON.stringify(batch))), batch)
  const update = sim.edit(batch)
  assert.equal(update.ok, true)
  assert.equal(plan.ir.entities.length, 2)
  assert.equal(sim.ir.entities.length, 3)
  assert.deepEqual(sim.query('ticks', 'supply'), ['North', 'South'])
  assert.ok(sim.graph.archetypes.some((s) => s.entities.join() === 'North,South'))
  assert.deepEqual(
    out.map((o) => [o.time, o.entity, o.name]),
    [
      [0, 'North', 'start'],
      [0.75, 'South', 'start'],
    ],
  )
  assert.equal(sim.read(ref('North', 'height')), 12)
  assert.equal(level(), 7)
  sim.advanceTo(1.24)
  assert.equal(sim.read(ref('North', 'ticks')), 1)
  assert.equal(sim.read(ref('South', 'ticks')), 0)
  assert.equal(sim.read(ref('North', 'supply')), 5)
  sim.advanceTo(1.25)
  assert.equal(sim.read(ref('North', 'supply')), 6)
  assert.equal(sim.read(ref('South', 'supply')), 5)
  sim.send('supply')
  assert.equal(level(), 12)
  assert.deepEqual(seen, [7, 12])
  off()
  assert.equal(sim.edit(detach('North', 'supply'), detach('South', 'supply')).ok, true)
  sim.advanceTo(2)
  assert.equal(sim.read(ref('North', 'height')), 3)
  assert.equal(sim.read(ref('North', 'ticks')), 2)
  assert.equal(sim.read(ref('South', 'ticks')), 1)
  assert.deepEqual(
    out.slice(2).map((o) => o.name),
    ['early', 'backup'],
  )
  assert.equal(sim.inspect().waiting, 0)
  sim.send('supply')
  assert.deepEqual(seen, [7, 12])
})

test('Deletion tombstones references, listeners and old delayed work even when IDs are reused in the same edit', () => {
  const outputs: Output[] = []
  const sim = plan.create({ onEmit: (o) => outputs.push(o) })
  const old = sim.handle('North')
  const read = sim.reader(ref('North', 'height'))
  const changes: number[] = []
  sim.subscribe(ref('North', 'height'), (value) => changes.push(value))
  sim.send('light')
  sim.send('raise', 1, old)
  assert.equal(sim.inspect().waiting, 2)
  assert.equal(sim.edit(despawn('North'), spawn(post('North'))).ok, true)
  assert.ok(!sim.alive(old))
  assert.ok(sim.alive(sim.handle('North')))
  assert.throws(() => read(), /만료/)
  const sent = sim.trySend('raise', 1, old)
  if (sent.ok) assert.fail()
  assert.equal(sent.error.code, 'ecs.stale')
  assert.equal(sim.inspect().waiting, 0)
  sim.send('raise')
  sim.advanceTo(3)
  assert.deepEqual(changes, [12])
  assert.equal(sim.read(ref('North', 'height')), 2)
  assert.deepEqual(
    outputs.map((o) => o.name),
    ['start', 'start'],
  )
})

test('Invalid batches and unresolved future replay targets leave the live graph, cursor and values untouched', () => {
  const sim = plan.create({ inputs: [cue(seconds(3), 'supply', 1, 'Generator')] })
  sim.advanceTo(0.2)
  const before = sim.inspect(),
    graph = sim.graph
  for (const command of [
    changes(despawn('Generator')),
    changes(spawn(post('North'))),
    changes(detach('North', 'ticks')),
    changes(attach('North', component('fuel', 1)), connect('North', relation('feed', 'Missing'))),
  ]) {
    assert.equal(sim.edit(command).ok, false)
    assert.deepEqual(sim.inspect(), before)
    assert.equal(sim.graph, graph)
  }
  sim.advanceTo(3)
  assert.equal(sim.read(charge), 7)
  assert.equal(sim.edit(despawn('Generator')).ok, true)
})

test('Relationships are linked as a complete graph, update derived subscriptions and cannot dangle', () => {
  const sim = plan.create()
  const link = (target: string) => connect('North', relation('feed', target))
  assert.equal(
    sim.edit(
      attach('North', derive('power', related('feed', 'charge'))),
      link('Aux'),
      spawn(battery('Aux')),
    ).ok,
    true,
  )
  const power = ref('North', 'power')
  const values: number[] = []
  sim.subscribe(power, (v) => values.push(v))
  sim.send('supply', 1, 'Generator')
  assert.equal(sim.edit(despawn('Aux')).ok, false)
  assert.equal(sim.edit(disconnect('North', 'feed'), link('Generator'), despawn('Aux')).ok, true)
  assert.equal(sim.read(power), 7)
  assert.deepEqual(values, [7])
})

test('Changing another entity preserves independent random streams and component reincarnation invalidates read handles', () => {
  const play = (mutate: boolean) => {
    const samples: Decision[] = []
    const sim = plan.create({ seed: 728, onDecision: (d) => samples.push(d) })
    const read = sim.reader(charge)
    for (let i = 0; i < 20; i++) {
      if (mutate && i === 7) {
        assert.equal(
          sim.edit(detach('Generator', 'charge'), attach('Generator', component('charge', 11))).ok,
          true,
        )
        assert.throws(() => read(), /만료/)
      }
      sim.send('sample')
    }
    return samples
  }
  assert.deepEqual(play(true), play(false))
})

test('An old subscription handle cannot remove the same callback after a new registration', () => {
  const sim = plan.create()
  const received: number[] = []
  const listener = (value: number) => received.push(value)
  const other = sim.subscribe(charge, () => {})
  const old = sim.subscribe(charge, listener)
  const duplicate = sim.subscribe(charge, listener)
  sim.send('supply')
  old()
  sim.send('supply')
  const next = sim.subscribe(charge, listener)
  duplicate()
  old()
  sim.send('supply')
  assert.deepEqual(received, [7, 17])
  assert.equal(sim.edit(despawn('North')).ok, true)
  sim.send('supply')
  assert.deepEqual(received, [7, 17, 22])
  next()
  other()
  sim.send('supply')
  assert.deepEqual(received, [7, 17, 22])
  sim.dispose()
})
