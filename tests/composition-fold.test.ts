import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  add,
  algebra,
  above,
  and,
  atomic,
  below,
  compileGame,
  compileGameResult,
  component,
  derive,
  divide,
  emit,
  entity,
  equals,
  event,
  game,
  guard,
  increment,
  maximum,
  minimum,
  multiply,
  not,
  onError,
  or,
  payload,
  primitive,
  recover,
  ref,
  sequence,
  set,
  when,
  type Expression,
  type Result,
} from '../packages/engine/src/composition'
import { declarationSource } from '../packages/engine/src/authoring'

function ok<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function fail(result: Result<unknown>) {
  if (result.ok) assert.fail('Expected an error')
  return result.error
}
const tariff = (denominator: Expression) =>
  game(
    entity(
      'Mill',
      component('flour', 0),
      when(event('grind'), set('flour', divide(payload(), denominator))),
    ),
  )
const zero = add(6, multiply(-2, 3))
const root = ['entities', 0, 'rules', 0, 'effects', 0, 'value']
test('A denominator computed from numeric constants fails at the original division in every source format', () => {
  for (const bad of [zero, minimum(2, divide(0, 3)), maximum(-1, multiply(-Number.MIN_VALUE, 0.5))]) {
    const source = tariff(bad)
    const problem = fail(compileGameResult(source))
    assert.equal(problem.phase, 'compile')
    assert.equal(problem.code, 'math.divideByZero')
    assert.deepEqual(problem.path, root)
    for (const format of ['json', 'yaml'] as const) {
      const text = format === 'json' ? JSON.stringify(source, null, 2) : stringify(source)
      const file = declarationSource(text, format)
      const issue = fail(compileGameResult(ok(file.read())))
      assert.deepEqual(issue, problem)
      const [where] = file.diagnose(issue)
      assert.equal(where.match, 'exact')
      assert.match(text.slice(where.start.offset, where.end.offset), /divide/)
    }
  }
  const nested = fail(compileGameResult(tariff(add(1, divide(2, zero)))))
  assert.deepEqual(nested.path, [...root, 'right', 'right'])
  const formula = compileGame(tariff(2)).formula('Mill', multiply(1, divide(4, zero)))
  assert.deepEqual(fail(formula).path, ['right'])
})
test('Numeric and boolean folds specialize executable code only and retain the original IR and dependencies', () => {
  const coefficient = divide(maximum(1, add(3, 5)), minimum(4, multiply(2, 3)))
  const allowed = and(above(coefficient, 1), not(below(2, 0)))
  const input = game(
    entity(
      'Mill',
      component('grain', 1),
      derive('flour', multiply(ref('grain'), coefficient)),
      when(event('grind'), guard(allowed, increment('grain', divide(4, add(1, 1))))),
    ),
  )
  const plan = compileGame(input)
  assert.deepEqual(plan.ir, input)
  assert.deepEqual(plan.graph.folded, { expressions: 12, predicates: 4 })
  assert.equal(Object.isFrozen(plan.graph.folded), true)
  assert.deepEqual(plan.graph.rules[0].failures, [])
  const run = plan.create()
  const query = ok(plan.formula('Mill', divide(ref('grain'), coefficient)))
  const predicate = ok(plan.predicate('Mill', allowed))
  assert.deepEqual(query.reads, ['Mill.grain'])
  assert.deepEqual(query.folded, { expressions: 5, predicates: 0 })
  assert.deepEqual(
    query.failures.map((x) => x.code),
    ['math.nonFinite'],
  )
  assert.deepEqual(predicate.folded, { expressions: 5, predicates: 4 })
  assert.deepEqual(predicate.failures, [])
  assert.deepEqual(ok(predicate.evaluate(run)), true)
  run.send('grind')
  assert.equal(run.read(ref('Mill', 'flour')), 6)
  assert.equal(ok(query.evaluate(run)), 1.5)
  assert.deepEqual(run.snapshot().game, input)
  const copy = compileGame(JSON.parse(JSON.stringify(input)))
  assert.deepEqual(copy.graph, plan.graph)
  run.dispose()
})
test('Overflow is still raised only when evaluated, allowing short-circuit and matching recovery', () => {
  const overflow = multiply(Number.MAX_VALUE, 2)
  const abort = minimum(0, overflow)
  const input = game(
    entity(
      'Mill',
      component('grain', 9),
      when(
        event('grind'),
        recover(
          atomic(sequence(increment('grain', -1), emit('cost', abort))),
          onError('math.nonFinite', emit('skip', ref('grain'))),
        ),
      ),
      when(event('unsafe'), emit('cost', abort)),
    ),
  )
  const plan = compileGame(input)
  const run = plan.create()
  assert.deepEqual(
    run.send('grind').map((o) => [o.name, o.value]),
    [['skip', 9]],
  )
  assert.equal(run.read(ref('Mill', 'grain')), 9)
  const problem = fail(run.trySend('unsafe'))
  assert.equal(problem.code, 'math.nonFinite')
  assert.equal(problem.phase, 'runtime')
  assert.deepEqual(problem.path, ['entities', 0, 'rules', 1, 'effects', 0, 'value', 'right'])
  const test = ok(plan.predicate('Mill', or(equals(2, add(1, 1)), above(abort, 0))))
  assert.equal(ok(test.evaluate(run)), true)
  const first = ok(plan.predicate('Mill', and(above(abort, 0), below(2, 1))))
  assert.equal(fail(first.evaluate(run)).code, 'math.nonFinite')
  run.dispose()
})
test('Never pre-evaluate host functions or erase a failing input when its coefficient is zero', () => {
  const calls: number[] = []
  const record = primitive({
    id: 'logger.read',
    version: 1,
    parameters: ['x'],
    options: z.null(),
    bind: () => (x) => {
      calls.push(x)
      return x
    },
  })
  const expr = multiply(zero, divide(record(null, add(1, 3)), payload()))
  const plan = compileGame(game(entity('Mill', when(event('turn'), emit('cycle', expr)))), {
    algebra: algebra(record),
  })
  assert.deepEqual(calls, [])
  assert.equal(plan.graph.operations[0].id, 'logger.read')
  assert.deepEqual(plan.graph.rules[0].failures.find((x) => x.code === 'math.divideByZero')?.path, [
    ...root,
    'right',
  ])
  const run = plan.create()
  assert.equal(fail(run.trySend('turn', 0)).code, 'math.divideByZero')
  assert.deepEqual(calls, [])
  assert.equal(run.send('turn', 2)[0].value, 0)
  assert.deepEqual(calls, [4])
  const missing = fail(plan.predicate('Mill', or(above(2, 1), equals(ref('missing'), 0))))
  assert.equal(missing.code, 'observation.reference')
  run.dispose()
})

test('Generated literal trees agree with independent arithmetic and a fully dynamic observation', () => {
  // The same leaves are bound through component reads in the control plan,
  // so none of its arithmetic or predicates can be constant-folded.
  const values = [-Number.MAX_VALUE, -1.5, -Number.MIN_VALUE, 0, 0.125, 3, 19, Number.MAX_VALUE]
  const plan = compileGame(
    game(
      entity(
        'Bench',
        values.map((value, i) => component('x' + i, value)),
      ),
    ),
  )
  const run = plan.create()
  let seed = 103
  const roll = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed >>> 8) % limit
  }
  type Tree = { literal: Expression; live: Expression; value: number }
  const tree = (depth: number): Tree => {
    if (!depth) {
      const i = roll(values.length)
      return { literal: values[i], live: ref('x' + i), value: values[i] }
    }
    const a = tree(depth - 1),
      b = tree(roll(depth))
    const pick = roll(5)
    const op = [add, multiply, minimum, maximum, divide][pick]
    const right = (e: Expression) => (pick === 4 ? maximum(0.5, e) : e)
    const l = a.value,
      r = b.value
    const value =
      Number.isFinite(l) && Number.isFinite(r)
        ? [l + r, l * r, Math.min(l, r), Math.max(l, r), l / Math.max(0.5, r)][pick]
        : NaN
    return { literal: op(a.literal, right(b.literal)), live: op(a.live, right(b.live)), value }
  }
  let finite = 0,
    overflow = 0
  for (let i = 0; i < 512; i++) {
    const { literal, live, value } = tree(1 + roll(5))
    const known = ok(plan.formula('Bench', literal))
    const unknown = ok(plan.formula('Bench', live))
    const actual = known.evaluate(run)
    assert.deepEqual(actual, unknown.evaluate(run))
    if (Number.isFinite(value)) {
      assert.equal(ok(actual), value)
      assert.ok(known.folded.expressions > 0)
      finite++
    } else {
      assert.equal(fail(actual).code, 'math.nonFinite')
      overflow++
    }
    const condition = (value: Expression) =>
      and(not(below(value, -2)), or(above(value, 4), equals(value, 0)))
    const result = ok(plan.predicate('Bench', condition(literal))).evaluate(run)
    assert.deepEqual(result, ok(plan.predicate('Bench', condition(live))).evaluate(run))
    if (Number.isFinite(value)) assert.equal(ok(result), value >= -2 && (value > 4 || value === 0))
  }
  assert.ok(finite > 300 && overflow > 50)
  run.dispose()
})
