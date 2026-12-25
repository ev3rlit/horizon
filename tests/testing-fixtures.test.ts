import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chance,
  component,
  emit,
  entity,
  equals,
  every,
  game,
  increment,
  P,
  ref,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { set, type ContextProgram } from '../packages/engine/src/context'
import { compileWorlds, type WorldOutput } from '../packages/engine/src/worlds'
import {
  compileTests,
  compileTestsResult,
  expectAt,
  suite,
  withContext,
  worldTest,
} from '../packages/engine/src/testing'

const contexts: ContextProgram = {
  version: 1,
  inputs: [{ id: 'economy.income', type: 'number', default: 2, min: 1, scopes: ['world'] }],
}
const income = ref('Depot', 'income')
const stock = ref('Depot', 'stock')
const depot = game(
  entity(
    'Depot',
    component('income', 1),
    component('stock', 0),
    component('bonuses', 0),
    when(
      every(seconds(0.25)),
      increment('stock', income),
      emit('delivery'),
      chance(P(0.5), increment('bonuses', 1), emit('bonus')),
    ),
  ),
)
const seed = 71
const bindings = [{ key: 'economy.income', target: income }]
const a = withContext(
  worldTest('A', depot, { seed, through: 1 }, expectAt(seconds(1), equals(stock, 20))),
  { program: contexts, bindings, values: { 'economy.income': 5 } },
)
const b = withContext(
  worldTest('B', depot, { seed, through: 1 }, expectAt(seconds(1), equals(stock, 8))),
  { program: contexts, bindings },
)

test('C1: context projections, pending timers and streams stay local in either case order', () => {
  const reference = compileTests(suite(b))
  const single = reference.run().cases[0]
  assert.equal(single.status, 'passed')
  for (const order of [
    [a, b],
    [b, a],
  ]) {
    const plan = compileTests(suite(order))
    assert.equal(plan.run().passed, true)
    assert.deepEqual(plan.run('B').cases[0], single)
    const actual: string[] = [],
      expected: string[] = []
    const paused = plan.replay('B').create({ onEmit: (o) => actual.push(o.name) })
    const solo = reference.replay('B').create({ onEmit: (o) => expected.push(o.name) })
    const other = plan.replay('A').create()
    try {
      assert.equal(other.read(income), 5)
      assert.equal(paused.read(income), 2)
      const before = paused.snapshot()
      assert.ok(before.timers.length)
      other.advanceToTick(1000000)
      assert.equal(other.read(stock), 20)
      assert.notDeepEqual(other.snapshot().streams, before.streams)
      other.dispose()
      assert.deepEqual(paused.snapshot(), before)
      assert.equal(actual.length, 0)
      for (const tick of [250000, 500000, 1000000]) {
        paused.advanceToTick(tick)
        solo.advanceToTick(tick)
        assert.deepEqual(paused.snapshot(), solo.snapshot())
        assert.deepEqual(actual, expected)
      }
      assert.equal(paused.read(stock), 8)
      assert.equal(actual.filter((name) => name === 'delivery').length, 4)
    } finally {
      other.dispose()
      paused.dispose()
      solo.dispose()
    }
  }
})

test('C1: the public world lifecycle isolates a paused sibling and its context after disposal', () => {
  const world = compileWorlds({
    version: 1,
    contexts,
    definitions: [{ id: 'depot', game: depot, clock: { hz: 4 } }],
  })
  for (const order of [
    ['A', 'B'],
    ['B', 'A'],
  ]) {
    const live = world.create(),
      control = world.create()
    try {
      const handles = new Map(order.map((id) => [id, live.instantiate('depot', id, seed)]))
      const active = handles.get('A')!,
        paused = handles.get('B')!
      const solo = control.instantiate('depot', 'B', seed)
      const actual: WorldOutput['output'][] = [],
        expected: WorldOutput['output'][] = []
      live.subscribe(paused, (o) => actual.push(o.output))
      control.subscribe(solo, (o) => expected.push(o.output))
      live.applyContext([set('economy.income', 5)], active)
      assert.equal(live.inspectContext('economy.income', active).value, 5)
      assert.equal(live.inspectContext('economy.income', paused).value, 2)
      for (const id of order) live.start(handles.get(id)!)
      control.start(solo)
      live.pause(paused)
      const before = live.snapshot(paused)
      live.advance(1)
      assert.notDeepEqual(live.snapshot(active).simulation.streams, before.simulation.streams)
      live.dispose(active)
      assert.deepEqual(live.snapshot(paused), before)
      assert.equal(actual.length, 0)
      live.resume(paused)
      for (const delta of [0.25, 0.25, 0.5]) {
        live.advance(delta)
        control.advance(delta)
        assert.deepEqual(live.snapshot(paused), control.snapshot(solo))
        assert.deepEqual(actual, expected)
      }
      assert.equal(actual.filter((o) => o.name === 'delivery').length, 4)
    } finally {
      live.close()
      control.close()
    }
  }
})

test('C1: invalid context overrides and projections fail before starting a game', () => {
  for (const [context, suffix] of [
    [{ program: contexts, bindings, values: { 'economy.income': 0 } }, ['values', 'economy.income']],
    [{ program: contexts, bindings: [{ key: 'absent', target: income }] }, ['bindings', 0, 'key']],
    [
      { program: contexts, bindings: [{ key: 'economy.income', target: ref('Depot', 'bad') }] },
      ['bindings', 0, 'target'],
    ],
  ] as const) {
    const result = compileTestsResult(
      suite({ ...b, context: { ...context, bindings: [...context.bindings] } }),
    )
    assert.equal(result.ok, false)
    if (!result.ok) assert.deepEqual(result.error.path, ['tests', 0, 'context', ...suffix])
  }
})
