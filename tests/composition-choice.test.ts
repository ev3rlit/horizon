import test from 'node:test'
import assert from 'node:assert/strict'
import {
  above,
  add,
  atomic,
  below,
  choose,
  compileGame,
  compileGameResult,
  component,
  derive,
  divide,
  emit,
  entity,
  equals,
  event,
  functions,
  game,
  increment,
  invoke,
  lambda,
  local,
  multiply,
  not,
  onError,
  parallel,
  payload,
  randomBetween,
  randomInteger,
  recover,
  ref,
  restoreGame,
  rule,
  seconds,
  sequence,
  set,
  wait,
  weight,
  weighted,
  when,
  withValue,
  withWeighted,
  type Effect,
  type Expression,
  type Random,
} from '../packages/engine/src/composition/index.js'
import { EngineFault } from '../packages/engine/src/result.js'

const x = ref('x')
const hp = ref('hp')
const world = (...effects: Effect[]) =>
  game(entity('A', component('x', 0), component('hp', 100), when(event('go'), ...effects)))
function values(effect: (value: ReturnType<typeof local>) => Effect, draw: Random, n: number, seed = 1) {
  const out: number[] = []
  const run = compileGame(world(withValue('v', draw, effect(local('v'))))).create({
    seed,
    onEmit: (e) => out.push(e.value as number),
  })
  for (let i = 0; i < n; i++) run.send('go')
  return out
}
const say = (value: Expression) => emit('v', value)
function failure(source: unknown) {
  const result = compileGameResult(source)
  if (result.ok) assert.fail('Expected a failure')
  return result.error
}
const effectPath = ['entities', 0, 'rules', 0, 'effects', 0]

test('choose returns the branch that applies wherever a value is read', () => {
  const plan = compileGame(
    game(
      entity(
        'A',
        component('hp', 100),
        derive('tier', choose(above(hp, 60), 3, choose(above(hp, 20), 2, 1))),
        when(event('hit'), increment(hp, multiply(-1, choose(above(payload(), 50), 50, payload())))),
      ),
    ),
  )
  const run = plan.create()
  const seen = [run.read(ref('A', 'tier'))]
  for (const hit of [30, 999, 30]) {
    run.send('hit', hit)
    seen.push(run.read(ref('A', 'tier')))
  }
  assert.deepEqual(seen, [3, 3, 1, 1])
  // Condition operands are dependencies, exactly like the values.
  assert.deepEqual(plan.graph.nodes.find((n) => n.id === 'A.tier')?.inputs, ['A.hp'])
})

test('Only the selected branch is evaluated, but both are checked', () => {
  const ratio = choose(equals(x, 0), 0, divide(10, x))
  const run = compileGame(world(emit('v', ratio), increment(x, 5))).create()
  assert.equal(run.send('go')[0].value, 0)
  assert.equal(run.send('go')[0].value, 2)
  const problem = failure(world(set(x, choose(above(1, 0), 1, ref('nope')))))
  assert.deepEqual(problem.path, [...effectPath, 'value', 'otherwise', 'component'])
})

test('A certain condition behaves the same with every optimization setting', () => {
  const source = world(
    emit('v', choose(above(2, 1), add(x, 7), divide(1, x))),
    emit('v', choose(not(above(2, 1)), 1, 9)),
  )
  for (const foldConstants of [true, false])
    for (const reuseOperands of [true, false]) {
      const run = compileGame(source, { optimizations: { foldConstants, reuseOperands } }).create()
      assert.deepEqual(
        run.send('go').map((e) => e.value),
        [7, 9],
      )
    }
  const zero = world(set(x, divide(1, choose(above(1, 0), 0, 1))))
  for (const foldConstants of [true, false]) {
    const run = compileGame(zero, { optimizations: { foldConstants } }).create()
    assert.throws(
      () => run.send('go'),
      (e: EngineFault) => e.data.code === 'math.divideByZero',
    )
  }
})

test('Units of both branches must agree', () => {
  const type = (unit: string) => ({ type: 'number' as const, default: 1, unit })
  const source = (otherwise: string) => ({
    version: 1,
    types: { a: type('m'), b: type('m'), c: type('s') },
    entities: [
      entity(
        'A',
        ...(['a', 'b', 'c'] as const).map((id) => ({ kind: 'data' as const, id })),
        when(event('go'), set(ref('a'), choose(above(ref('b'), 0), ref('b'), ref(otherwise)))),
      ),
    ],
    systems: [],
  })
  compileGame(source('b'))
  assert.match(failure(source('c')).code, /^unit\./)
})

test('Random values stay in range, reach both integer ends and repeat with the seed', () => {
  const reals = values(say, randomBetween(-2, 3), 2000)
  assert.ok(reals.every((v) => v >= -2 && v < 3))
  assert.ok(Math.abs(reals.reduce((a, b) => a + b, 0) / reals.length - 0.5) < 0.15)
  const dice = values(say, randomInteger(1, 6), 3000)
  for (let face = 1; face <= 6; face++) {
    const count = dice.filter((v) => v === face).length
    assert.ok(count > 400 && count < 600, face + ' × ' + count)
  }
  assert.equal(
    dice.every((v) => Number.isInteger(v) && v >= 1 && v <= 6),
    true,
  )
  assert.deepEqual(values(say, randomInteger(1, 6), 50), dice.slice(0, 50))
  assert.notDeepEqual(values(say, randomInteger(1, 6), 50, 2), dice.slice(0, 50))
  assert.deepEqual(values(say, randomInteger(4, 4), 3), [4, 4, 4])
})

test('One draw is one value however often it is read, and bounds may come from state', () => {
  const run = compileGame(
    world(
      withValue(
        'n',
        randomInteger(payload(), add(payload(), 1000)),
        emit('a', local('n')),
        emit('b', local('n')),
        sequence(wait(seconds(1)), emit('c', local('n'))),
      ),
    ),
  )
  const seen: number[] = []
  const world1 = run.create({ onEmit: (e) => seen.push(e.value as number) })
  world1.send('go', 5000)
  const saved = JSON.parse(JSON.stringify(world1.snapshot()))
  world1.advanceTo(1)
  assert.equal(seen.length, 3)
  assert.equal(new Set(seen).size, 1)
  assert.ok(seen[0] >= 5000 && seen[0] <= 6000)
  // A save keeps both the value in flight and the position of the stream.
  const next: number[] = []
  const copy = restoreGame(saved, { onEmit: (e) => next.push(e.value as number) })
  copy.advanceTo(1)
  assert.equal(next[0], seen[0])
  world1.send('go', 1)
  copy.send('go', 1)
  assert.deepEqual(next.slice(1), seen.slice(3))
})

test('A draw follows the same stream as chance and does not disturb another rule', () => {
  const source = (extra: boolean) =>
    game(
      entity(
        'A',
        component('x', 0),
        rule('one', when(event('go'), withValue('v', randomBetween(0, 1), emit('one', local('v'))))),
        ...(extra
          ? [
              rule(
                'two',
                when(event('go'), withValue('v', randomBetween(0, 1), emit('two', local('v')))),
              ),
            ]
          : []),
      ),
    )
  const play = (extra: boolean) => {
    const run = compileGame(source(extra)).create({ seed: 9 })
    return Array.from({ length: 20 }, () => run.send('go').find((e) => e.name === 'one')!.value)
  }
  assert.deepEqual(play(true), play(false))
  const plan = compileGame(source(false))
  const report = plan.explain()
  if (!report.ok) assert.fail(JSON.stringify(report.error))
  assert.equal(report.value.units.find((u) => u.id === 'A#one')?.determinism, 'seeded')
})

test('Invalid ranges are refused before a draw, and a rule can recover from them', () => {
  for (const draw of [
    randomBetween(1, 1),
    randomBetween(2, 1),
    randomInteger(2, 1),
    randomInteger(0.5, 3),
    randomInteger(0, 2 ** 40),
  ]) {
    const problem = failure(world(withValue('v', draw, say(local('v')))))
    assert.equal(problem.code, 'random.range')
    assert.deepEqual(problem.path, [...effectPath, 'value'])
  }
  const plan = compileGame(
    world(
      recover(
        withValue('v', randomInteger(1, payload()), say(local('v'))),
        onError('random.range', emit('none', 0)),
      ),
    ),
  )
  const tried = plan.create({ seed: 3 })
  assert.equal(tried.send('go', 0)[0].name, 'none')
  assert.equal(tried.snapshot().streams.length, 0)
  const clean = plan.create({ seed: 3 })
  assert.deepEqual(tried.send('go', 100)[0].value, clean.send('go', 100)[0].value)
  const paths = plan.failurePaths()
  if (!paths.ok) assert.fail(JSON.stringify(paths.error))
  assert.ok(paths.value.rules[0].handled.some((f) => f.code === 'random.range'))
})

test('A random value exists only under a name and never inside atomic', () => {
  const raw = (effect: unknown) => ({
    ...world(set(x, 1)),
    entities: [
      {
        kind: 'entity',
        id: 'A',
        components: [component('x', 0)],
        rules: [{ kind: 'when', trigger: event('go'), effects: [effect] }],
      },
    ],
  })
  const target = { kind: 'ref', component: 'x' }
  const draw = randomBetween(0, 1)
  const named = (value: unknown) => ({ kind: 'withValue', id: 'v', value, effects: [set(x, 1)] })
  compileGame(raw(named(draw)))
  assert.equal(failure(raw({ kind: 'set', target, value: draw })).code, 'schema.invalid')
  assert.equal(failure(raw(named({ kind: 'add', left: 1, right: draw }))).code, 'schema.invalid')
  const inside = failure(world(atomic(withValue('v', randomBetween(0, 1), set(x, local('v'))))))
  assert.equal(inside.code, 'atomic.unsupported')
  // Draw first, then change state together.
  compileGame(world(withValue('v', randomBetween(0, 1), atomic(set(x, local('v'))))))
})

test('A forged save cannot claim a stream for a rule that never draws', () => {
  const run = compileGame(world(set(x, 1))).create()
  const saved = { ...run.snapshot(), streams: [{ rule: 'A#0', state: 1 }] }
  assert.throws(() => restoreGame(saved))
})

test('weighted runs exactly one option with the declared odds', () => {
  const plan = compileGame(
    world(
      weighted(
        weight(70, emit('common', 1)),
        weight(25, [set(x, 5), emit('rare', add(x, 1))]),
        weight(5, emit('legend', 1)),
        weight(0, emit('never', 1)),
      ),
    ),
  )
  const count: Record<string, number> = {}
  const run = plan.create({ seed: 4 })
  const total = 4000
  for (let i = 0; i < total; i++) {
    const out = run.send('go')
    assert.equal(out.length, 1)
    count[out[0].name] = (count[out[0].name] ?? 0) + 1
    if (out[0].name === 'rare') assert.equal(out[0].value, 6)
  }
  assert.equal(count.never, undefined)
  for (const [name, odds] of [
    ['common', 0.7],
    ['rare', 0.25],
    ['legend', 0.05],
  ] as const)
    assert.ok(Math.abs(count[name] / total - odds) < 0.03, name + ' ' + count[name])
})

test('Weights can change with state, and an option cannot affect the choice being made', () => {
  const plan = compileGame(
    world(
      weighted(
        weight(x, [set(x, 0), emit('a', 1)]),
        weight(add(1, multiply(-1, x)), [set(x, 1), emit('b', 1)]),
      ),
    ),
  )
  const run = plan.create()
  const names = Array.from({ length: 6 }, () =>
    run
      .send('go')
      .map((e) => e.name)
      .join(),
  )
  assert.deepEqual(names, ['b', 'a', 'b', 'a', 'b', 'a'])
  // Every weight is zero or negative, so there is nothing to choose.
  const empty = compileGame(
    world(weighted(weight(x, emit('a', 1)), weight(multiply(-1, hp), emit('b', 1)))),
  )
  assert.throws(
    () => empty.create().send('go'),
    (e: EngineFault) => e.data.code === 'random.range',
  )
})

test('withWeighted names one value and keeps the locals of its caller', () => {
  const plan = compileGame(
    world(
      withValue(
        'roll',
        1000,
        withWeighted(
          'gold',
          [weight(1, 10), weight(1, add(local('roll'), 20)), weight(2, 30)],
          emit('gold', local('gold')),
          emit('outer', local('roll')),
        ),
      ),
    ),
  )
  const run = plan.create({ seed: 2 })
  const seen = new Map<number, number>()
  for (let i = 0; i < 2000; i++) {
    const [gold, outer] = run.send('go')
    assert.equal(outer.value, 1000)
    seen.set(gold.value as number, (seen.get(gold.value as number) ?? 0) + 1)
  }
  assert.deepEqual(
    [...seen.keys()].sort((a, b) => a - b),
    [10, 30, 1020],
  )
  assert.ok(Math.abs(seen.get(30)! / 2000 - 0.5) < 0.05)
})

test('Malformed options are refused while authoring', () => {
  const refused = (run: () => unknown) =>
    assert.throws(run, (e: EngineFault) => e.data.code === 'weight.invalid')
  refused(() => weighted())
  refused(() => weighted(weight(-1, emit('a', 1))))
  refused(() => weighted(weight(Number.NaN, emit('a', 1))))
  refused(() => weighted(weight(0, emit('a', 1)), weight(0, emit('b', 1))))
  refused(() => withWeighted('v', [], emit('a', 1)))
})

test('Functions can choose and draw, and calls inside both are expanded', () => {
  const plan = compileGame(
    game(
      functions({
        low: lambda(['v', 'limit'], ({ v, limit }) => below(v, limit)),
        capped: lambda(['v', 'cap'], ({ v, cap }) => choose(invoke('low', v, cap), v, cap)),
        roll: lambda(['faces'], ({ faces }) =>
          withValue('n', randomInteger(1, invoke('capped', faces, 6)), emit('v', local('n'))),
        ),
      }),
      entity('A', when(event('go'), parallel(invoke('roll', 100), invoke('roll', 2)))),
    ),
  )
  const run = plan.create()
  const rows = Array.from({ length: 200 }, () => run.send('go').map((e) => e.value as number))
  assert.equal(Math.max(...rows.map((r) => r[0])), 6)
  assert.equal(Math.max(...rows.map((r) => r[1])), 2)
  assert.deepEqual(
    plan.declarationOf([...effectPath, 'effects', 0, 'value', 'max', 'condition', 'left']).path,
    [...effectPath, 'effects', 0, 'args', 0],
  )
})
