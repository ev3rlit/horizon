import assert from 'node:assert/strict'
import test from 'node:test'
import {
  game,
  entity,
  component,
  derive,
  event,
  when,
  payload,
  ref,
  set,
  increment,
  emit,
  after,
  seconds,
  cue,
  compileGame,
  sequence,
  parallel,
  divide,
  multiply,
  minimum,
  above,
  boost,
  atomic,
  fail,
  recover,
  onError,
  guard,
  replayFrames,
} from '../packages/engine/src/composition'
const speed = ref('Car', 'speed'),
  eta = ref('Car', 'eta'),
  paid = ref('Car', 'paid')
const movement = parallel(set('speed', payload()), emit('motor'), after(seconds(2), emit('arrived')))
const car = entity(
  'Car',
  component('speed', 5),
  component('paid', 0),
  component('fuel', 8),
  derive('duplicate', multiply(ref('speed'), 2)),
  derive('eta', divide(10, ref('speed'))),
  when(event('go'), movement),
  when(event('drive'), sequence(increment('paid', 1), emit('ticket'), movement)),
  when(event('repair'), recover(movement, onError('math.divideByZero', emit('fallback', ref('speed'))))),
  when(event('effect'), boost('speed', -5, seconds(1))),
  when(event('safe'), atomic(sequence(increment('paid', 1), set('speed', payload())))),
)
for (const scheduled of [false, true]) {
  test(
    'Failure while settling a derived value restores the whole stage and discards its wait ' +
      (scheduled ? 'in a recording' : 'on send'),
    () => {
      const log: string[] = []
      const plan = compileGame(game(car))
      const run = plan.create({
        ...(scheduled && { inputs: [cue(seconds(1), 'drive', 0)] }),
        onEmit: (o) => log.push(o.name),
        onChange: (t) => log.push(t.target),
        onEffect: (e) => log.push(e.kind),
      })
      run.subscribe(speed, (value) => log.push('speed=' + value))
      const bad = scheduled ? run.tryAdvanceTo(1) : run.trySend('drive', 0)
      assert.ok(!bad.ok)
      assert.equal(bad.error.code, 'math.divideByZero')
      assert.deepEqual(bad.error.path, ['entities', 0, 'components', 4, 'value'])
      assert.equal(bad.error.context.tick, scheduled ? 1000000 : 0)
      assert.equal(run.read(paid), 1)
      assert.equal(run.read(speed), 5)
      assert.equal(run.read(eta), 2)
      assert.equal(run.read(ref('Car', 'duplicate')), 10)
      assert.deepEqual(log, ['Car.paid', 'ticket'])
      assert.equal(run.inspect().waiting, 0)
      assert.deepEqual(plan.restore(run.snapshot()).inspect(), run.inspect())
      assert.equal(run.trySend('safe', 0).ok, false)
      assert.equal(run.read(paid), 1)
      assert.equal(run.trySend('effect').ok, false)
      assert.deepEqual(run.inspect().boosts, [])
      assert.deepEqual(log, ['Car.paid', 'ticket'])
      assert.equal(run.send('repair', 0)[0].value, 5)
      assert.deepEqual(log, ['Car.paid', 'ticket', 'fallback'])
      run.send('go', 2)
      run.advanceTo(5)
      assert.equal(run.read(speed), 2)
      assert.equal(run.read(eta), 5)
      assert.equal(log.filter((id) => id === 'motor').length, 1)
      assert.equal(log.filter((id) => id === 'arrived').length, 1)
    },
  )
}
test('A cascading edge failure cannot leave latches armed or leak another entity’s partial change', () => {
  const attempts: string[] = []
  const signal = ref('Valve', 'pressure')
  const plan = compileGame(
    game(
      entity('Valve', component('pressure', 1), when(event('pump'), set('pressure', payload()))),
      entity(
        'Tank',
        component('volume', 1),
        when(
          above(signal, 5),
          increment('volume', 1),
          emit('opened'),
          guard(above(signal, 8), fail('tank.full')),
        ),
      ),
      entity(
        'Check',
        component('count', 0),
        when(above(signal, 3), increment('count', 1), emit('logged')),
      ),
    ),
  )
  const run = plan.create({ onEmit: (e) => attempts.push(e.name) })
  const initial = run.snapshot()
  assert.equal(run.trySend('pump', 10).ok, false)
  assert.deepEqual(run.snapshot(), initial)
  assert.deepEqual(attempts, [])
  run.send('pump', 7)
  assert.deepEqual(attempts.sort(), ['logged', 'opened'])
  assert.equal(run.read(ref('Tank', 'volume')), 2)
})
test('Expiration that would invalidate a derived value is retryable from the previous stable time', () => {
  const log: string[] = []
  const plan = compileGame(
    game(
      entity(
        'Reservoir',
        component('pressure', 1),
        derive('flow', divide(4, ref('pressure'))),
        when(event('open'), sequence(boost('pressure', 2, seconds(1)), set('pressure', 0))),
        when(event('fix'), set('pressure', 4)),
      ),
    ),
  )
  const run = plan.create({ onEffect: (e) => log.push(e.kind) })
  run.send('open')
  run.advanceTo(0.5)
  const stable = run.snapshot()
  const failure = run.tryAdvanceTo(1)
  assert.equal(!failure.ok && failure.error.code, 'math.divideByZero')
  assert.deepEqual(run.snapshot(), stable)
  assert.deepEqual(log, ['apply'])
  run.send('fix')
  run.advanceTo(1)
  assert.deepEqual(log, ['apply', 'expire'])
  assert.equal(run.read(ref('Reservoir', 'flow')), 1)
  const frames = replayFrames(plan.ir, { inputs: [cue(seconds(0), 'open')], through: 2 })
  assert.equal(frames.next().value?.tick, 0)
  assert.equal(frames.next().value?.error?.code, 'math.divideByZero')
  assert.equal(frames.next().done, true)
})

test('Rolling back one expiration preserves the declaration order of unrelated effects in a checkpoint', () => {
  const plan = compileGame(
    game(
      entity(
        'Meter',
        component('x', 1),
        component('y', 1),
        derive('ratio', divide(ref('y'), ref('x'))),
        when(
          event('start'),
          sequence(boost('x', 3, seconds(1)), boost('y', 2, seconds(5)), set('x', 0)),
        ),
        when(event('fix'), set('x', 2)),
      ),
    ),
  )
  const run = plan.create()
  run.send('start')
  const before = run.snapshot()
  assert.equal(run.tryAdvanceTo(1).ok, false)
  assert.deepEqual(run.snapshot(), before)
  run.send('fix')
  run.advanceTo(1)
  assert.equal(run.read(ref('Meter', 'ratio')), 1.5)
})
test('Overflow in a derived column reports its own source location and leaves the same successful action reusable', () => {
  const plan = compileGame(
    game(
      entity(
        'Coil',
        component('x', 2),
        derive('voltage', multiply(2, ref('x'))),
        when(event('raise'), increment('x', payload())),
      ),
    ),
  )
  const run = plan.create()
  const error = run.trySend('raise', Number.MAX_VALUE)
  assert.ok(!error.ok)
  assert.equal(error.error.code, 'math.nonFinite')
  assert.deepEqual(error.error.path, ['entities', 0, 'components', 1, 'value'])
  assert.equal(run.read(ref('Coil', 'x')), 2)
  assert.equal(run.trySend('raise', 1).ok, true)
  assert.equal(run.read(ref('Coil', 'voltage')), 6)
})

test('A finite clamp cannot mask an overflowing expression or a timed pulse', () => {
  const max = Number.MAX_VALUE
  const rule = when(event('charge'), set('voltage', minimum(max, multiply(payload(), 2))))
  const plan = compileGame(
    game(
      entity(
        'Coil',
        component('voltage', max, { min: 0, max }),
        rule,
        when(event('surge'), boost('voltage', max, seconds(2), 'pulse')),
        when(event('ground'), set('voltage', 0)),
      ),
    ),
  )
  const run = plan.create()
  const overflow = run.trySend('charge', max)
  assert.ok(!overflow.ok)
  assert.equal(overflow.error.code, 'math.nonFinite')
  assert.deepEqual(overflow.error.path.slice(-2), ['value', 'right'])
  run.send('surge')
  const before = run.snapshot()
  const pulse = run.tryAdvanceTo(1)
  assert.ok(!pulse.ok)
  assert.equal(pulse.error.code, 'math.nonFinite')
  assert.equal(pulse.error.context.target, 'Coil.voltage')
  assert.deepEqual(run.snapshot(), before)
  run.send('ground')
  run.advanceTo(1)
  assert.equal(run.read(ref('Coil', 'voltage')), max)
})
