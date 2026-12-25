import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  after,
  at,
  below,
  chance,
  compileGame,
  component,
  cue,
  derive,
  emit,
  entity,
  event,
  game,
  guard,
  increment,
  multiply,
  P,
  parallel,
  payload,
  ref,
  seconds,
  sequence,
  set,
  wait,
  when,
  type Output,
} from '../packages/engine/src/composition'

test('A nested sequence waits for the last parallel branch, then reads its settled dependencies', () => {
  const entry = () =>
    sequence(
      wait(seconds(1)),
      parallel(
        after(seconds(0.4), emit('light', payload())),
        sequence(emit('ring'), wait(seconds(0.2)), set('bell', payload())),
        wait(seconds(0.3)),
      ),
      emit('ready', ref('echo')),
    )
  const script = game(
    entity(
      'Tower',
      component('bell', 0),
      derive('echo', multiply(2, ref('bell'))),
      when(event('call'), sequence(emit('enter'), entry(), wait(seconds(0.5)), emit('leave'))),
      when(event('interrupt'), set('bell', payload())),
    ),
  )
  const plan = compileGame(JSON.parse(JSON.stringify(script)))
  const outputs: Output[] = []
  const run = plan.create({ onEmit: (o) => outputs.push(o) })
  run.send('call', 6)
  assert.equal(run.inspect().waiting, 1)
  run.advanceTo(1)
  assert.equal(run.inspect().waiting, 3)
  run.send('interrupt', 7)
  run.advanceTo(1.2)
  assert.equal(run.read(ref('Tower', 'bell')), 6)
  run.advanceTo(1.3)
  run.send('interrupt', 8)
  run.advanceTo(2)
  assert.deepEqual(
    outputs.map(({ time, name, value }) => [time, name, value]),
    [
      [0, 'enter', 1],
      [1, 'ring', 1],
      [1.4, 'light', 6],
      [1.4, 'ready', 16],
      [1.9, 'leave', 1],
    ],
  )
  assert.equal(run.inspect().next, null)
  assert.equal(run.inspect().waiting, 0)
})

test('A stage sees a single snapshot, sequence commits between stages, skipped waits do not stall a join', () => {
  const outputs: Output[] = []
  const run = compileGame(
    game(
      entity(
        'Dock',
        component('n', 0),
        derive('count', multiply(10, ref('n'))),
        when(
          event('go'),
          sequence(
            parallel(set('n', 1), emit('previous', ref('count')), guard(below(3, 2), wait(seconds(3)))),
            chance(P(0), after(seconds(3), emit('skipped'))),
            emit('current', ref('count')),
            increment('n', 2),
            emit('next', ref('count')),
          ),
        ),
      ),
    ),
  ).create({ onEmit: (o) => outputs.push(o) })
  run.send('go')
  assert.equal(run.inspect().waiting, 0)
  assert.deepEqual(
    outputs.map((o) => [o.time, o.name, o.value]),
    [
      [0, 'previous', 0],
      [0, 'current', 10],
      [0, 'next', 30],
    ],
  )
})

test('Tied timers precede waits, waits keep FIFO order and replays follow both at any frame rate', () => {
  const score = game(
    entity(
      'Gate',
      component('n', 0),
      when(event('queue'), after(seconds(0.5), emit('wait', payload()))),
      when(at(seconds(1)), emit('timer')),
      when(event('test'), emit('input')),
    ),
  )
  const inputs = [cue(seconds(0.5), 'queue', 2), cue(seconds(0.5), 'queue', 3), cue(seconds(1), 'test')]
  const plan = compileGame(score)
  const run = (frequency: number) => {
    const outputs: Output[] = []
    const sim = plan.create({ inputs, onEmit: (o) => outputs.push(o) })
    for (let i = 1; i < frequency; i++) sim.advanceTo(i / frequency)
    sim.advanceTo(1)
    return outputs.map((o) => [o.time, o.name, o.value])
  }
  assert.deepEqual(run(1), [
    [1, 'timer', 1],
    [1, 'wait', 2],
    [1, 'wait', 3],
    [1, 'input', 1],
  ])
  assert.deepEqual(run(1), run(144))
})
