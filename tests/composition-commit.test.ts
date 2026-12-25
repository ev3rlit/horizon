import assert from 'node:assert/strict'
import test from 'node:test'
import {
  after,
  at,
  compileGame,
  component,
  cue,
  divide,
  emit,
  entity,
  event,
  game,
  increment,
  parallel,
  payload,
  ref,
  rule,
  seconds,
  sequence,
  set,
  when,
  type GameInput,
  type Output,
} from '../packages/engine/src/composition'

const cast = sequence(increment('mana', -3), emit('sound'), set('damage', divide(10, payload())))
const mana = ref('Player', 'mana')
const damage = ref('Player', 'damage')

function player(inputs: GameInput[] = []) {
  const changes: number[] = []
  const outputs: Output[] = []
  const sim = compileGame(
    game(
      entity(
        'Player',
        component('mana', 10),
        component('damage', 0),
        rule('cast', when(event('cast'), cast)),
        when(event('delay'), after(seconds(0.5), cast)),
        when(
          event('sameStage'),
          parallel(emit('cancel'), after(seconds(1), emit('late')), set('damage', divide(3, payload()))),
        ),
        when(at(seconds(2)), emit('timer')),
      ),
    ),
  ).create({ inputs, onEmit: (o) => outputs.push(o) })
  sim.subscribe(mana, (value) => changes.push(value))
  return { sim, changes, outputs }
}

test('Committed stages notify exactly once on failure, and the next input has its own batch', () => {
  const { sim, changes, outputs } = player()
  assert.throws(() => sim.send('cast', 0), /0으로/)
  assert.deepEqual([sim.read(mana), sim.read(damage)], [7, 0])
  assert.deepEqual(changes, [7])
  assert.deepEqual(
    outputs.map((o) => o.name),
    ['sound'],
  )
  assert.deepEqual(sim.send('cast', 2), [outputs[1]])
  assert.deepEqual([sim.read(mana), sim.read(damage)], [4, 5])
  assert.deepEqual(changes, [7, 4])
  assert.deepEqual(
    outputs.map((o) => o.name),
    ['sound', 'sound'],
  )
})

test('Pending writes, wait registrations and output of the failing stage never escape', () => {
  const { sim, outputs } = player()
  assert.throws(() => sim.send('sameStage', 0), /0으로/)
  assert.equal(sim.inspect().waiting, 0)
  sim.advanceTo(2)
  assert.deepEqual(
    outputs.map((o) => o.name),
    ['timer'],
  )
})

for (const mode of ['recorded', 'delayed'] as const)
  test(
    'A ' + mode + ' failure consumes its own entry, keeps the next input and timer, and commits once',
    () => {
      const { sim, changes, outputs } = player([
        cue(seconds(0.5), mode === 'recorded' ? 'cast' : 'delay', 0),
        cue(seconds(1), 'cast', 2),
      ])
      assert.throws(() => sim.advanceTo(2), /0으로/)
      assert.equal(sim.time, mode === 'recorded' ? 0.5 : 1)
      assert.equal(sim.inspect().next, 1)
      assert.deepEqual(changes, [7])
      assert.deepEqual(
        outputs.map((o) => o.name),
        ['sound'],
      )
      sim.advanceTo(2)
      assert.equal(sim.read(damage), 5)
      assert.deepEqual(changes, [7, 4])
      assert.deepEqual(
        outputs.map((o) => o.name),
        ['sound', 'sound', 'timer'],
      )
    },
  )

test('A subscriber failure does not suppress the other post-commit deliveries or replay a committed action', () => {
  const { sim, changes, outputs } = player()
  const second: number[] = []
  const off = sim.subscribe(mana, () => {
    throw new Error('offline meter')
  })
  sim.subscribe(mana, (value) => second.push(value))
  assert.throws(() => sim.send('cast', 2))
  off()
  assert.deepEqual(changes, [7])
  assert.deepEqual(second, [7])
  assert.deepEqual(
    outputs.map((o) => o.name),
    ['sound'],
  )
  sim.send('cast', 5)
  assert.deepEqual(second, [7, 4])
  assert.deepEqual(
    outputs.map((o) => o.name),
    ['sound', 'sound'],
  )
})
