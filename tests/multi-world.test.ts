import assert from 'node:assert/strict'
import test from 'node:test'
import {
  at,
  fail,
  chance,
  component,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  P,
  ref,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { compileWorlds, type WorldOutput } from '../packages/engine/src/worlds'

const hp = ref('Knight', 'hp')
const battle = game(
  entity(
    'Knight',
    component('hp', 100),
    component('luck', 0),
    when(at(seconds(0)), emit('ready')),
    when(at(seconds(1)), increment('hp', -10), emit('hit')),
    when(every(seconds(0.25)), chance(P(0.5), increment('luck', 1), emit('lucky'))),
    when(event('wound'), increment('hp', -1)),
  ),
)
const definition = { id: 'battle', game: battle, clock: { hz: 60 } }

test('Multi-Instance Battle: B is identical to a solo run at each boundary of A’s lifetime', () => {
  const plan = compileWorlds({ version: 1, definitions: [definition] })
  const live = plan.create()
  const control = plan.create()
  const a = live.instantiate('battle', 'A', 71)
  const b = live.instantiate('battle', 'B', 71)
  const solo = control.instantiate('battle', 'B', 71)
  const actual: WorldOutput[] = [],
    expected: WorldOutput[] = []
  live.subscribe(b, (o) => actual.push(o))
  control.subscribe(solo, (o) => expected.push(o))
  const compare = () => {
    assert.deepEqual(live.snapshot(b), control.snapshot(solo))
    assert.deepEqual(
      actual.map((o) => o.output),
      expected.map((o) => o.output),
    )
  }
  live.start(a)
  live.start(b)
  control.start(solo)
  compare()
  assert.deepEqual(
    actual.map((o) => o.output.name),
    ['ready'],
  )
  live.pause(a)
  live.advance(1)
  control.advance(1)
  compare()
  assert.deepEqual([live.read(a, hp), live.read(b, hp)], [100, 90])
  const before = live.snapshot(b)
  live.step(a, 60)
  assert.equal(live.inspect(a).status, 'paused')
  assert.equal(live.read(a, hp), 90)
  assert.deepEqual(live.snapshot(b), before)
  compare()
  live.resume(a)
  const target = live.entity(a, 'Knight')
  live.post(a, 'wound', 1, target)
  live.stop(a)
  assert.equal(live.read(a, hp), 90)
  live.dispose(a)
  compare()
  const next = live.instantiate('battle', 'A', 71)
  live.start(next)
  assert.throws(() => live.post(a, 'wound'), /world.stale/)
  assert.throws(() => live.post(next, 'wound', 1, target), /world.stale/)
  assert.throws(() => live.pause(solo), /world.stale/)
  live.advance(0.5)
  control.advance(0.5)
  assert.equal(live.read(next, hp), 100)
  compare()
  live.close()
  control.close()
})

test('World Lifecycle Test: failed preparation and duplicate commands leave no owners or clocks', () => {
  const live = compileWorlds({ version: 1, definitions: [definition] }).create()
  const baseline = live.stats()
  assert.throws(() => live.instantiate('missing', 'A'), /world.definition/)
  assert.throws(() => live.instantiate('battle', 'A', -1))
  assert.deepEqual(live.stats(), baseline)
  for (let i = 0; i < 100; i++) {
    const a = live.instantiate('battle', 'A', i)
    assert.throws(() => live.instantiate('battle', 'A'), /world.duplicate/)
    assert.throws(() => live.resume(a), /world.transition/)
    let count = 0
    const off = live.subscribe(a, () => count++)
    live.start(a)
    assert.throws(() => live.start(a), /world.transition/)
    assert.equal(count, 1)
    live.pause(a)
    live.advance(15)
    live.post(a, 'wound')
    assert.equal(live.stats().inputs, 1)
    live.step(a)
    assert.equal(live.read(a, hp), 99)
    live.resume(a)
    live.advance(0.5)
    assert.equal(live.inspect(a).steps, 31)
    assert.equal(live.stats().subscriptions, 1)
    assert.ok(live.stats().timers > 0)
    live.stop(a)
    assert.throws(() => live.post(a, 'wound'), /world.transition/)
    live.dispose(a)
    assert.throws(() => live.dispose(a), /world.stale/)
    off()
    assert.deepEqual(live.stats(), baseline)
  }
  live.close()
  live.close()
  assert.throws(() => live.instantiate('battle', 'A'), /world.closed/)
})

test('output receiver failure cannot undo the simulation, swallow a sibling or reenter a step', () => {
  const live = compileWorlds({ version: 1, definitions: [definition] }).create()
  const a = live.instantiate('battle', 'A')
  const events: string[] = []
  live.subscribe(a, () => live.dispose(a))
  live.subscribe(a, (o) => events.push(o.output.name))
  live.start(a)
  live.advance(1)
  assert.equal(live.read(a, hp), 90)
  assert.equal(events.filter((name) => name === 'hit').length, 1)
  assert.ok(
    live
      .diagnostics()
      .some(
        (d) =>
          d.code === 'world.observer' && d.context.committed === true && d.cause?.code === 'world.busy',
      ),
  )
  const b = live.reset(a)
  assert.throws(() => live.read(a, hp), /world.stale/)
  assert.equal(live.inspect(b).status, 'ready')
  assert.equal(live.read(b, hp), 100)
  assert.equal(live.stats().subscriptions, 0)
  live.close()
})

test('an unhandled failure isolates the failed world and reports its source, tick and operation', () => {
  const broken = game(entity('Gate', component('open', 0), when(at(seconds(0.5)), fail('gate.jam'))))
  const live = compileWorlds({
    version: 1,
    definitions: [{ id: 'broken', game: broken }, definition],
  }).create()
  const a = live.instantiate('broken', 'A')
  const b = live.instantiate('battle', 'B')
  live.start(a)
  live.start(b)
  const [failure] = live.advance(1)
  assert.equal(failure.code, 'gate.jam')
  assert.deepEqual(failure.path.slice(0, 3), ['definitions', 0, 'game'])
  assert.equal(failure.context.operation, 'step')
  assert.equal(failure.context.tick, 500000)
  assert.equal(live.inspect(a).status, 'failed')
  assert.equal(live.read(b, hp), 90)
  live.close()
  assert.deepEqual(live.list(), [])
})
