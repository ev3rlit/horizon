import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileGame,
  component,
  emit,
  entity,
  event,
  game,
  interpolate,
  magnitude,
  squareRoot,
  onError,
  payload,
  recover,
  ref,
  set,
  when,
  type Result,
} from '../src/engine/composition'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const large = Number.MAX_VALUE
const plan = compileGame(game(entity('Dial', component('value', 0))))
test('Interpolation includes both endpoints even when the interval or the intermediate product overflows', () => {
  const run = plan.create()
  for (const [a, b, t, expected] of [
    [large, 1, 1, 1],
    [1, large, 0, 1],
    [-large, large, 0, -large],
    [large, -large, 1, -large],
    [-large, large, 0.5, 0],
    [-large, large, 0.75, large / 2],
    [-large, 0, 1.5, large / 2],
    [large, 0, 1.5, -large / 2],
    [-large / 2, large, -0.25, -large * 0.875],
  ]) {
    const expr = value(plan.formula('Dial', interpolate(a, b, t)))
    const got = value(expr.evaluate(run))
    if (t === 0 || t === 1 || expected === 0) assert.equal(got, expected)
    else
      assert.ok(
        Math.abs(got / expected - 1) < 4 * Number.EPSILON,
        JSON.stringify({ a, b, t, expected, got }),
      )
  }
  run.dispose()
})
test('A finite input can overflow a built-in without invalidating the simulation or bypassing recovery', () => {
  for (const expr of [magnitude(large, payload()), interpolate(0, large, payload())]) {
    const deck = compileGame(
      game(
        entity(
          'Dial',
          component('value', 5),
          when(
            event('move'),
            recover(
              set('value', expr),
              onError({ code: 'math.nonFinite', kind: 'failure' }, emit('warning')),
            ),
          ),
        ),
      ),
    )
    const run = deck.create()
    assert.deepEqual(
      value(run.trySend('move', large)).map((o) => o.name),
      ['warning'],
    )
    assert.equal(run.read(ref('Dial', 'value')), 5)
    run.send('move', 1)
    assert.equal(run.read(ref('Dial', 'value')), large)
    const routes = value(deck.failurePaths()).rules[0]
    assert.deepEqual(
      routes.handled.map((s) => [s.code, s.kind]),
      [['math.nonFinite', 'failure']],
    )
    run.dispose()
  }
})

test('A negative square root names the offending number and the authored expression. It can be recovered and re-evaluated', () => {
  const deck = compileGame(
    game(
      entity(
        'Dial',
        component('value', 0),
        when(
          event('compute'),
          recover(set('value', squareRoot(payload())), onError('math.negativeRoot', emit('negative'))),
        ),
      ),
    ),
  )
  const run = deck.create()
  assert.deepEqual(
    run.send('compute', -1).map((o) => o.name),
    ['negative'],
  )
  const bad = value(deck.formula('Dial', squareRoot(-4))).evaluate(run)
  if (bad.ok) assert.fail()
  assert.equal(bad.error.code, 'math.negativeRoot')
  assert.equal(bad.error.kind, 'failure')
  assert.equal(bad.error.context.operation, 'math.sqrt')
  assert.equal(bad.error.cause?.context.value, -4)
  for (const x of [0, 4, 1e-70, Number.MIN_VALUE, Number.MAX_VALUE]) {
    run.send('compute', x)
    assert.equal(run.read(ref('Dial', 'value')), Math.sqrt(x))
  }
  run.dispose()
})
