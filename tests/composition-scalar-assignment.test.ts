import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  add,
  boost,
  compileGame,
  component,
  derive,
  divide,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  payload,
  ref,
  seconds,
  set,
  system,
  when,
  type Game,
  type Simulation,
} from '../packages/engine/src/composition'

// The change callback requires the full stage, including the rollback journal.
// Compare externally visible state after each event, including rejected writes.
function paired(source: Game, run: (sim: Simulation, send: Simulation['trySend']) => void) {
  const plan = compileGame(source)
  const direct = plan.create()
  const observed = plan.create({ onChange: () => {} })
  try {
    run(direct, (name, input, target) => {
      const a = direct.trySend(name, input, target)
      assert.deepEqual(a, observed.trySend(name, input, target))
      assert.deepEqual(direct.inspect(), observed.inspect())
      assert.deepEqual(direct.snapshot(), observed.snapshot())
      assert.equal(direct.broadcastStats().batch, 0)
      return a
    })
  } finally {
    direct.dispose()
    observed.dispose()
  }
}

test('a later handler reads the clamped write and its terminal derivation in the same event', () => {
  paired(
    game(
      entity(
        'Mill',
        component('speed', 1, { min: 0, max: 5 }),
        component('distance', 0),
        derive('rate', multiply(2, ref('speed'))),
        when(event('move'), increment('speed', payload())),
        when(event('move'), increment('distance', ref('rate'))),
      ),
    ),
    (sim, send) => {
      for (const x of [3, 20, -2, 0, -0, -20]) assert(send('move', x).ok)
      assert.equal(sim.read(ref('Mill', 'distance')), 8 + 10 + 6 + 6 + 6)
      assert.equal(sim.read(ref('Mill', 'rate')), 0)
    },
  )
})

test('a failed derivation restores its one write and keeps earlier handlers and their causes', () => {
  paired(
    game(
      [1, 2, 3].map((speed, i) =>
        entity('Car' + i, component('speed', speed), derive('eta', divide(12, ref('speed')))),
      ),
      system('Adjust', matching('speed'), when(event('drive'), increment('speed', payload()))),
    ),
    (sim, send) => {
      const failure = send('drive', -2)
      assert(!failure.ok)
      assert.equal(failure.error.code, 'math.divideByZero')
      assert.equal(failure.error.context.committed, true)
      assert.deepEqual(
        [0, 1, 2].map((i) => sim.read(ref('Car' + i, 'speed'))),
        [-1, 2, 3],
      )
      assert.deepEqual(
        [0, 1, 2].map((i) => sim.read(ref('Car' + i, 'eta'))),
        [-12, 6, 4],
      )
      assert(send('drive', 3).ok)
    },
  )
})

test('ordered cross-row reads see the prefix and keep scalar overflow and expression diagnostics', () => {
  paired(
    game(
      [0, 1, 2].map((i) => entity('Pump' + i, component('volume', i + 1))),
      system(
        'Flow',
        matching('volume'),
        when(event('load'), set('volume', add(ref('Pump0', 'volume'), payload()))),
        when(event('split'), set('volume', divide(12, payload()))),
        when(event('fill'), increment('volume', payload())),
      ),
    ),
    (sim, send) => {
      assert(send('load', 4).ok)
      assert.deepEqual(
        [0, 1, 2].map((i) => sim.read(ref('Pump' + i, 'volume'))),
        [5, 9, 9],
      )
      assert(!send('split', 0).ok)
      assert(send('fill', Number.MAX_VALUE, 'Pump1').ok)
      assert(!send('fill', Number.MAX_VALUE, 'Pump1').ok)
      assert(send('split', 4).ok)
    },
  )
})

test('a handler that installs an effect returns the rest of the dispatch to normal stages', () => {
  paired(
    game(
      entity(
        'Wheel',
        component('force', 1),
        component('turns', 0),
        when(event('turn'), increment('turns', 1)),
        when(event('turn'), boost('force', 4, seconds(1))),
        when(event('turn'), increment('force', 2)),
        derive('power', multiply(3, ref('force'))),
        derive('output', add(1, ref('power'))),
      ),
    ),
    (sim, send) => {
      assert(send('turn').ok)
      assert.equal(sim.read(ref('Wheel', 'force')), 7)
      assert.equal(sim.read(ref('Wheel', 'output')), 22)
      assert(send('turn').ok)
    },
  )
})
