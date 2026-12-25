import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  add,
  above,
  algebra,
  and,
  chance,
  compileGame,
  compileGameResult,
  component,
  createGameCompiler,
  cue,
  derive,
  divide,
  emit,
  entity,
  equals,
  event,
  game,
  guard,
  increment,
  multiply,
  onError,
  or,
  P,
  payload,
  primitive,
  recover,
  ref,
  seconds,
  sequence,
  set,
  when,
  type GamePlan,
  type Optimizations,
} from '../packages/engine/src/composition'

function options(mask: number): Optimizations {
  return {
    foldConstants: !!(mask & 1),
    prunePredicates: !!(mask & 2),
    reuseOperands: !!(mask & 4),
    fuseArithmetic: !!(mask & 8),
  }
}
const x = ref('x')
const model = game(
  entity(
    'Pump',
    component('x', 0),
    component('y', 0),
    derive('total', add(multiply(x, add(1, 1)), ref('y'))),
    when(
      event('rise'),
      sequence(
        increment('x', payload()),
        guard(and(equals(1, 1), above(x, 0), equals(0, 0)), set('y', multiply(add(x, 2), add(x, 2)))),
        guard(or(equals(1, 1), above(divide(1, payload()), 0)), emit('pressure', ref('total'))),
        chance(P(0.5), emit('test', x)),
      ),
    ),
    when(
      event('loss'),
      recover(set('x', divide(4, payload())), onError('math.divideByZero', emit('empty'))),
    ),
    when(event('overflow'), set('x', add(multiply(payload(), Number.MAX_VALUE), divide(1, x)))),
  ),
)
const inputs = [
  cue(seconds(0), 'rise', 2),
  cue(seconds(0.25), 'loss', 0),
  cue(seconds(0.5), 'rise', 0),
  cue(seconds(0.75), 'rise', -2),
  cue(seconds(1), 'overflow', 2),
]
function observe(plan: GamePlan) {
  const tape = plan.replay({ inputs, through: 1, step: 0.125, seed: 23 })
  if (!tape.ok) assert.fail(JSON.stringify(tape.error))
  const sim = plan.create({ seed: 23 })
  const results = inputs.map((input) => {
    sim.advanceTo(input.at)
    return { result: sim.trySend(input.event, input.value), snapshot: sim.snapshot() }
  })
  sim.dispose()
  return { frames: [...tape.value], results, failures: plan.failurePaths() }
}

test('All sixteen optimization settings agree on each checkpoint, RNG, recovery, output and first fault', () => {
  const baseline = compileGame(model, { optimizations: options(0) })
  const expected = observe(baseline)
  const end = expected.results.at(-1)!.result
  assert.ok(!end.ok)
  assert.equal(end.error.code, 'math.nonFinite')
  assert.equal(end.error.path.at(-1), 'left')
  assert.deepEqual(baseline.graph.folded, { expressions: 0, predicates: 0 })
  const compiler = createGameCompiler()
  for (let mask = 0; mask < 16; mask++) {
    const optimizations = options(mask)
    const full = compileGame(model, { optimizations })
    const next = compiler.compile(model, { optimizations })
    assert.equal(next.report.counts.reused, 0)
    if (mask) assert.equal(next.report.compiled[0].reason, 'options')
    const incremental = compiler.compile(model, { optimizations })
    assert.equal(incremental.report.counts.reused, 3)
    assert.deepEqual(incremental.plan.explain(), full.explain())
    assert.deepEqual(observe(full), expected, 'full ' + mask)
    assert.deepEqual(observe(incremental.plan), expected, 'incremental ' + mask)
    if (mask === 15) {
      const report = full.explain({ topic: 'optimization' })
      assert.ok(report.ok)
      for (const name of ['constant-folding', 'predicate-pruning', 'operand-reuse', 'arithmetic-fusion'])
        assert.ok(
          report.value.optimizations?.some((item) => item.name === name && item.count > 0),
          name,
        )
    }
  }
})

test('Pruning still validates skipped terms and never erases a preceding host call. Reuse never combines host siblings', () => {
  let calls = 0
  const read = primitive({
    id: 'lab.read',
    version: 1,
    options: z.null(),
    parameters: ['x'],
    bind: () => (v) => {
      calls++
      return v
    },
  })
  const op = read(null, ref('x'))
  const unsafe = above(divide(1, add(1, -1)), 0)
  for (let mask = 0; mask < 16; mask++) {
    const config = { algebra: algebra(read), optimizations: options(mask) }
    const invalid = compileGameResult(
      game(entity('A', when(event('go'), guard(and(equals(1, 2), unsafe), emit('miss'))))),
      config,
    )
    assert.ok(!invalid.ok)
    assert.equal(invalid.error.code, 'math.divideByZero')
    const plan = compileGame(
      game(
        entity(
          'A',
          component('x', 1),
          when(
            event('go'),
            sequence(
              guard(and(above(op, 0), equals(1, 2), above(op, 0)), emit('skipped')),
              emit('next', add(op, op)),
            ),
          ),
        ),
      ),
      config,
    )
    calls = 0
    assert.deepEqual(
      plan
        .create()
        .send('go')
        .map((o) => o.value),
      [2],
    )
    assert.equal(calls, 3)
  }
})
