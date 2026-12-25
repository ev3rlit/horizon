import test from 'node:test'
import assert from 'node:assert/strict'
import * as z from 'zod'
import {
  above,
  absolute,
  add,
  atMost,
  atomic,
  between,
  bounds,
  clampTo,
  compileGame,
  component,
  curry,
  defineFeature,
  easeIn,
  easeOut,
  emit,
  entity,
  event,
  functionSchema,
  game,
  guard,
  increment,
  interpolate,
  invoke,
  lambda,
  library,
  local,
  match,
  maximum,
  multiply,
  negate,
  none,
  not,
  otherwise,
  parallel,
  partial,
  payload,
  primitive,
  readFunction,
  ref,
  seconds,
  sequence,
  set,
  smoothstep,
  subtract,
  toggle,
  transition,
  unless,
  wait,
  when,
  withValue,
  xor,
  type Condition,
  type Effect,
  type Expression,
} from '../packages/engine/src/composition/index.js'
import { EngineFault } from '../packages/engine/src/result.js'

const read = (id: string) => ref('Rig', id)
function start(effect: Effect, initial: Record<string, number> = {}) {
  const columns = { a: 0, b: 0, c: 0, x: 0, ...initial }
  return compileGame(
    game(
      entity(
        'Rig',
        Object.entries(columns).map(([id, value]) => component(id, value)),
        when(event('go'), effect),
      ),
    ),
  ).create()
}
function evaluate(value: Expression, input = 0, initial = {}) {
  const run = start(set('x', value), initial)
  run.send('go', input)
  return run.read(read('x'))
}
const holds = (condition: Condition, initial = {}) => {
  const run = start(guard(condition, set('x', 1)), initial)
  run.send('go')
  return run.read(read('x')) === 1
}
const code = (expected: string) => (error: unknown) =>
  error instanceof EngineFault && error.data.code === expected

const mitigated = lambda(['armor', 'scale', 'attack'], ({ armor, scale, attack }) =>
  maximum(0, subtract(multiply(attack, scale), armor)),
)

test('A function is plain data and expands to the declaration written by hand', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(mitigated)), {
    kind: 'function',
    parameters: ['armor', 'scale', 'attack'],
    body: maximum(0, subtract(multiply(local('attack'), local('scale')), local('armor'))),
  })
  assert.deepEqual(invoke(mitigated, 3, 2, payload()), maximum(0, subtract(multiply(payload(), 2), 3)))
  assert.equal(evaluate(invoke(mitigated, 3, 2, payload()), 10), 17)
})

test('partial keeps supplied arguments inspectable and composes in any grouping', () => {
  const guarded = partial(mitigated, 3)
  assert.deepEqual(guarded.parameters, ['scale', 'attack'])
  assert.deepEqual(guarded.bound, { armor: 3 })
  assert.deepEqual(partial(guarded, 2), partial(mitigated, 3, 2))
  assert.deepEqual(partial(mitigated), mitigated)
  assert.deepEqual(invoke(partial(mitigated, 3, 2, payload())), invoke(mitigated, 3, 2, payload()))
  const saved = readFunction(JSON.parse(JSON.stringify(guarded)))
  assert.deepEqual(invoke(saved, 2, payload()), invoke(mitigated, 3, 2, payload()))
  assert.equal(mitigated.bound, undefined)
})

test('curry collects one argument at a time and every prefix can be reused', () => {
  const armored = curry(mitigated)(3)
  assert.deepEqual(armored(2)(payload()), invoke(mitigated, 3, 2, payload()))
  assert.deepEqual(armored(4)(payload()), invoke(mitigated, 3, 4, payload()))
  assert.deepEqual(curry(add)(1)(2), add(1, 2))
  assert.deepEqual(partial(interpolate, 0, 10)(0.5), interpolate(0, 10, 0.5))
  const scaled = primitive({
    id: 'test.scale',
    version: 1,
    parameters: ['value', 'factor'],
    options: z.null(),
    bind: () => (value, factor) => value * factor,
  })
  assert.deepEqual(curry(scaled)(null)(3)(4), scaled(null, 3, 4))
  assert.deepEqual(partial(scaled, null, 3)(4), scaled(null, 3, 4))
  // Variadic declarations state how many arguments complete the call.
  const twice = curry(sequence as (...effects: Effect[]) => Effect, 2)
  assert.deepEqual(
    (twice(set('a', 1)) as (e: Effect) => Effect)(set('b', 2)),
    sequence(set('a', 1), set('b', 2)),
  )
  assert.throws(() => curry(sequence as () => Effect), code('function.arity'))
})

test('A function may return a condition or effects and may use another function', () => {
  const inRange = lambda(['low', 'high', 'value'], ({ low, high, value }) => between(value, low, high))
  const safe = partial(inRange, 0, 5)
  assert.equal(holds(invoke(safe, 5)), true)
  assert.equal(holds(invoke(safe, 6)), false)
  const hit = lambda(['armor', 'attack'], ({ armor, attack }) => [
    increment('a', invoke(mitigated, armor, 1, attack)),
    increment('b', 1),
  ])
  const run = start(sequence(invoke(partial(hit, 2), payload())))
  run.send('go', 5)
  assert.deepEqual([run.read(read('a')), run.read(read('b'))], [3, 1])
})

test('Substitution neither replaces shadowed names nor captures the caller', () => {
  const body = lambda(['amount'], ({ amount }) =>
    withValue(
      'cost',
      100,
      set('a', add(local('cost'), amount)),
      withValue('amount', 7, set('b', local('amount'))),
    ),
  )
  const run = start(withValue('cost', 1, invoke(body, local('cost'))))
  run.send('go')
  assert.deepEqual([run.read(read('a')), run.read(read('b'))], [101, 7])
  // Swapping arguments must be simultaneous, not one replacement after another.
  const minus = lambda(['x', 'y'], ({ x, y }) => subtract(x, y))
  assert.deepEqual(invoke(minus, local('y'), local('x')), subtract(local('y'), local('x')))
})

test('Operation options are data even when they resemble a parameter', () => {
  const opaque = { ...local('value') }
  const call = {
    kind: 'call' as const,
    id: 'test.op',
    version: 1,
    options: opaque,
    args: [local('value')],
  }
  assert.deepEqual(invoke(lambda(['value'], call), 4), { ...call, args: [4] })
})

test('Malformed functions and calls are rejected with a code', () => {
  assert.throws(() => lambda(['a'], local('b')), code('function.unbound'))
  assert.throws(() => lambda(['a', 'a'], local('a')), code('function.duplicateParameter'))
  assert.throws(() => (invoke as (...args: unknown[]) => unknown)(mitigated, 1), code('function.arity'))
  assert.throws(
    () => (partial as (...args: unknown[]) => unknown)(mitigated, 1, 2, 3, 4),
    code('function.arity'),
  )
  assert.throws(() => readFunction({ kind: 'function', parameters: [], body: { kind: 'nope' } }))
})

test('A JSON document can carry a function through the ordinary feature library', () => {
  const features = library({
    hazard: defineFeature(z.strictObject({ id: z.string(), damage: functionSchema }), ({ id, damage }) =>
      entity(
        id,
        component('hp', 20),
        when(
          event('hit'),
          increment('hp', negate(invoke(readFunction(damage), payload()) as Expression)),
        ),
      ),
    ),
  })
  const document = JSON.parse(
    JSON.stringify({
      version: 1,
      compose: [{ use: 'hazard', options: { id: 'Door', damage: partial(mitigated, 3, 2) } }],
    }),
  )
  const run = compileGame(game(...features.expand(document))).create()
  run.send('hit', 5)
  assert.equal(run.read(ref('Door', 'hp')), 13)
})

test('Logic combinators match their truth tables', () => {
  const a = above(ref('a'), 0),
    b = above(ref('b'), 0)
  for (const x of [0, 1])
    for (const y of [0, 1]) {
      const state = { a: x, b: y }
      assert.equal(holds(xor(a, b), state), x !== y)
      assert.equal(holds(none(a, b), state), !x && !y)
      const run = start(unless(a, set('x', 1)), state)
      run.send('go')
      assert.equal(run.read(read('x')), 1 - x)
    }
  for (const value of [1, 2, 3]) assert.equal(holds(atMost(value, 2)), value <= 2)
})

test('match runs one case on one state, in order, with an otherwise', () => {
  const alive = above(ref('a'), 0)
  // The first case makes the second true. Only the first may run.
  const effects = match(
    guard(alive, set('a', 0), increment('b', 1)),
    guard(not(alive), increment('b', 10)),
    otherwise(increment('b', 100)),
  )
  const run = start(effects, { a: 1 })
  run.send('go')
  assert.equal(run.read(read('b')), 1)
  run.send('go')
  assert.equal(run.read(read('b')), 11)

  const tier = (limit: number, result: number) => guard(above(payload(), limit), set('c', result))
  for (const wrap of [(e: Effect) => e, (e: Effect) => atomic(e)])
    for (const [input, expected] of [
      [30, 3],
      [15, 2],
      [5, 1],
      [0, 9],
    ]) {
      const run = start(wrap(match(tier(20, 3), tier(10, 2), tier(1, 1), otherwise(set('c', 9)))))
      run.send('go', input)
      assert.equal(run.read(read('c')), expected)
    }
})

test('A delayed case does not reopen the choice, and following effects still run', () => {
  const alive = above(ref('a'), 0)
  const run = start(
    sequence(
      match(guard(alive, set('a', 0), wait(seconds(1)), set('b', 1)), otherwise(set('b', 100))),
      set('c', 1),
    ),
    { a: 1 },
  )
  run.send('go')
  assert.deepEqual(
    ['a', 'b'].map((id) => run.read(read(id))),
    [0, 0],
  )
  run.advanceTo(2)
  assert.deepEqual(
    ['b', 'c'].map((id) => run.read(read(id))),
    [1, 1],
  )
})

test('match rejects cases that could never be chosen', () => {
  assert.throws(() => match(), code('match.case'))
  assert.throws(() => match(otherwise(emit('x'))), code('match.case'))
  assert.throws(() => match(otherwise(emit('x')), guard(above(1, 0), emit('y'))), code('match.case'))
  assert.throws(() => match(parallel(emit('x'))), code('match.case'))
})

test('State helpers change only the named state', () => {
  const run = start(sequence(transition(ref('a'), 1, 2, increment('b', 1)), toggle(ref('c'))), { a: 1 })
  run.send('go')
  run.send('go')
  assert.deepEqual(
    ['a', 'b', 'c'].map((id) => run.read(read(id))),
    [2, 1, 0],
  )
})

test('Arithmetic and easing helpers agree with their definitions', () => {
  for (const value of [-2, -0.5, 0, 0.25, 0.5, 1, 3]) {
    const t = Math.min(1, Math.max(0, value))
    const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12)
    near(evaluate(subtract(payload(), 2), value), value - 2)
    near(evaluate(absolute(payload()), value), Math.abs(value))
    near(evaluate(clampTo(payload(), bounds(-1, 1)), value), Math.min(1, Math.max(-1, value)))
    near(evaluate(easeIn(payload()), value), t * t)
    near(evaluate(easeOut(payload()), value), 1 - (1 - t) ** 2)
    near(evaluate(smoothstep(payload()), value), t * t * (3 - 2 * t))
  }
})
