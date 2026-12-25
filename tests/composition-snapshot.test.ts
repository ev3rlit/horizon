import test from 'node:test'
import assert from 'node:assert/strict'
import {
  after,
  at,
  boost,
  bounds,
  chance,
  compileGame,
  component,
  cue,
  derive,
  effect,
  emit,
  entity,
  event,
  every,
  fail,
  game,
  increment,
  multiply,
  onError,
  ownedBy,
  parallel,
  payload,
  P,
  recover,
  ref,
  reject,
  seconds,
  sequence,
  set,
  spawn,
  despawn,
  wait,
  when,
  restoreGame,
  snapshotSchema,
  stack,
  type SimulationOptions,
  type Snapshot,
} from '../packages/engine/src/composition'

const load = ref('Cabin', 'load')
const cabin = entity(
  'Cabin',
  component('load', 10, bounds(0, 100)),
  derive('display', multiply(ref('load'), 2)),
  when(every(seconds(0.5)), chance(P(0.4), increment('load', 1))),
  when(at(seconds(0.25)), emit('intro')),
  when(
    event('start'),
    sequence(
      parallel(
        after(seconds(1), emit('switch', payload())),
        after(seconds(1.5), increment('load', payload())),
        wait(seconds(0.8)),
      ),
      emit('ready', ref('display')),
      after(seconds(0.25), emit('leave')),
    ),
  ),
  when(event('ice'), effect('ice', boost('load', -4, seconds(3), 'pulse'), stack(2))),
  when(
    event('repair'),
    sequence(
      recover(reject('lift.broken'), onError('lift.broken', after(seconds(2), fail('lift.stuck')))),
      emit('never'),
    ),
  ),
  when(event('set'), set('load', payload())),
)
const plan = compileGame(game(cabin))
const copy = <T>(a: T): T => JSON.parse(JSON.stringify(a))
const observe = (list: unknown[]): SimulationOptions => ({
  onChange: (v) => list.push(v),
  onDecision: (v) => list.push(v),
  onEmit: (v) => list.push(v),
  onError: (v) => list.push(v),
  onEffect: (v) => list.push(v),
})
test('Portable checkpoints resume multiple waits with shared joins, live pulse, timer, PRNG and input cursor', () => {
  const a: unknown[] = [],
    b: unknown[] = []
  const before = plan.create({
    seed: 98765,
    inputs: [cue(seconds(0.1), 'ice'), cue(seconds(2), 'set', 50)],
    ...observe(a),
  })
  before.send('start', 7)
  before.advanceTo(0.6)
  const saved = before.snapshot()
  assert.ok(snapshotSchema.safeParse(copy(saved)).success)
  assert.equal(saved.flow.waits.length, 3)
  assert.ok(Object.isFrozen(saved.flow.nodes[0]))
  assert.ok(!JSON.stringify(saved).includes('onEmit'))
  const next = plan.restore(copy(saved), observe(b))
  assert.deepEqual(b, [])
  assert.deepEqual(next.inspect(), before.inspect())
  a.length = 0
  for (const t of [0.8, 1, 1.5, 1.75, 2, 2.1, 3.1, 30]) {
    before.advanceTo(t)
    next.advanceTo(t)
    assert.deepEqual(next.inspect(), before.inspect())
    assert.deepEqual(b, a)
    assert.deepEqual(next.snapshot(), before.snapshot())
  }
  assert.deepEqual(
    b.filter((e: any) => e.name).map((e: any) => e.name),
    ['switch', 'ready', 'leave'],
  )
})
test('The original error remains a data cause after restoring a suspended recovery', () => {
  const sim = plan.create()
  sim.send('repair')
  sim.advanceTo(0.1)
  const other = restoreGame(copy(sim.snapshot()))
  const result = other.tryAdvanceTo(3)
  if (result.ok) assert.fail()
  assert.equal(result.error.code, 'lift.stuck')
  assert.equal(result.error.cause?.code, 'lift.broken')
  assert.deepEqual(sim.tryAdvanceTo(3), result)
  assert.equal(other.tryAdvanceTo(4).ok, true)
})
test('A checkpoint of a changed graph carries generations, retained target effects and a relative timer', () => {
  const sim = plan.create()
  sim.advanceTo(0.75)
  const motor = entity(
    'Motor',
    when(event('wind'), effect('wind', boost(load, 2, seconds(2)), stack(1), ownedBy('target'))),
  )
  assert.ok(sim.edit(spawn(motor), spawn(entity('Driver', when(at(seconds(1)), emit('start'))))).ok)
  sim.send('wind')
  assert.ok(sim.edit(despawn('Motor')).ok)
  const saved = copy(sim.snapshot())
  assert.throws(() => plan.restore(saved), /snapshot.plan/)
  const names: string[] = []
  const copySim = restoreGame(saved, { onEmit: (v) => names.push(v.name) })
  assert.deepEqual(sim.handle('Driver'), copySim.handle('Driver'))
  assert.deepEqual(sim.inspect(), copySim.inspect())
  copySim.advanceTo(1.74)
  assert.deepEqual(names, [])
  copySim.advanceTo(1.75)
  assert.deepEqual(names, ['start'])
  copySim.advanceTo(3)
  sim.advanceTo(3)
  assert.deepEqual(sim.inspect(), copySim.inspect())
})
test('Invalid snapshots, cursor, indexes, effect lifetime and rule references fail before replacing live state', () => {
  const sim = plan.create({ inputs: [cue(seconds(4), 'set', 10)] })
  sim.send('start', 3)
  sim.send('ice')
  sim.advanceTo(0.6)
  const saved = sim.snapshot()
  const invalid: ((s: Snapshot) => void)[] = [
    (s) => s.base.pop(),
    (s) => (s.base[0] = 111),
    (s) => (s.births[0] = 9999),
    (s) => (s.cursor = 1),
    (s) => (s.timers[0].due = 0),
    (s) => (s.timers.length = 0),
    (s) => (s.flow.waits[0].done = 1000),
    (s) => s.streams.push({ rule: 'fake', state: 1 }),
    (s) => (s.modifiers[0].layers[0].end = 3),
    (s) => (s.flow.waits.length = 0),
    (s) => s.flow.nodes.push(s.flow.nodes[0]),
  ]
  for (const mutate of invalid) {
    const item = copy(saved)
    mutate(item)
    const result = sim.rollback(item)
    if (result.ok) assert.fail(String(mutate))
    assert.equal(result.error.phase, 'validation')
    assert.deepEqual(sim.snapshot(), saved)
  }
})
test('Rollback detaches stale readers and subscriptions. Disposing a run is idempotent', () => {
  const sim = plan.create()
  const before = sim.snapshot(),
    updates: number[] = []
  const read = sim.reader(load)
  sim.subscribe(load, (v) => updates.push(v))
  sim.send('set', 7)
  assert.equal(read(), 7)
  assert.ok(sim.rollback(copy(before)).ok)
  assert.equal(sim.read(load), 10)
  assert.throws(read, /만료/)
  sim.send('set', 5)
  assert.deepEqual(updates, [7])
  sim.dispose()
  sim.dispose()
  const end = sim.trySend('set', 1)
  if (end.ok) assert.fail()
  assert.equal(end.error.code, 'runtime.disposed')
  assert.equal(sim.tryAdvanceTo(0).ok, false)
  assert.throws(() => sim.subscribe(load, () => {}))
})
