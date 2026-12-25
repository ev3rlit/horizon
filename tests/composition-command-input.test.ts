import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  component,
  entity,
  event,
  when,
  payload,
  increment,
  ref,
  emit,
  type Result,
} from '../packages/engine/src/composition'
import {
  domain,
  command,
  integerInput,
  numberInput,
  compileDomain,
  compileDomainResult,
  sphere,
  sweep,
} from '../packages/engine/src/domains'
import { behavior, perform, compileBehaviorResult, compileBehavior } from '../packages/engine/src/ai'

function unwrap<T>(result: Result<T>): T {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}

const amount = ref('Crate', 'amount')
const crate = entity(
  'Crate',
  component('amount', 0),
  when(event('load'), increment('amount', payload()), emit('loaded')),
)
const player = () =>
  domain(
    crate,
    command('pack', 'load', 'Crate', 1, integerInput(1, 3)),
    command('balance', 'load', 'Crate', 0, numberInput(-0.5, 0.5)),
    command('restock', 'load', 'Crate', 4),
  )

test('The same bounded command accepts inclusive endpoints, preserves the fallback and never dispatches invalid values', () => {
  const original = player()
  for (const doc of [original, JSON.parse(JSON.stringify(original)), parse(stringify(original))]) {
    const plan = compileDomain(doc)
    const heard: string[] = []
    const { run, act } = plan.create({ onEmit: (o) => heard.push(o.name) })
    unwrap(act('pack'))
    unwrap(act('pack', 1))
    unwrap(act('pack', 3))
    unwrap(act('balance', -0.5))
    unwrap(act('balance', 0.125))
    unwrap(act('balance', 0.5))
    unwrap(act('restock'))
    assert.equal(run.read(amount), 9.125)
    const before = run.snapshot()
    for (const [id, arg] of [
      ['pack', 0],
      ['pack', -1],
      ['pack', 4],
      ['pack', 2.1],
      ['pack', NaN],
      ['balance', Infinity],
      ['balance', -Infinity],
      ['balance', 0.5001],
      ['restock', 4],
      ['pack', '2' as unknown as number],
      ['balance', null as unknown as number],
    ] as const) {
      const result = act(id, arg)
      assert.ok(!result.ok)
      assert.equal(result.error.code, 'domain.argument')
      assert.equal(result.error.kind, 'rejection')
      assert.deepEqual(result.error.context, { id, committed: false })
      assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
    }
    assert.deepEqual(run.snapshot(), before)
    assert.deepEqual(heard, Array(7).fill('loaded'))
    run.dispose()
  }
})

test('The compiler locates invalid argument constraints and defaults even before a command is used', () => {
  for (const [input, fallback, path, code] of [
    [integerInput(1, 3), 1.5, ['commands', 0, 'value'], 'domain.argument'],
    [numberInput(-0.8, 1.2), -1, ['commands', 0, 'value'], 'domain.argument'],
    [integerInput(5, 1), 1, ['commands', 0, 'input'], 'domain.inputRange'],
    [integerInput(0, Number.MAX_SAFE_INTEGER + 1), 1, ['commands', 0, 'input', 'max'], 'schema.invalid'],
  ] as const) {
    const bad = domain(crate, command('load', 'load', 'Crate'))
    Object.assign(bad.commands[0], { input, value: fallback })
    const result = compileDomainResult(bad)
    assert.ok(!result.ok)
    assert.deepEqual(result.error.path, path)
    assert.equal(result.error.code, code)
  }
})

test('AI actions link against the same input contract and keep a reproducible argument in their decision', () => {
  const plan = compileDomain(player())
  const manual = plan.create()
  const controlled = plan.create()
  for (const value of [3, undefined, 2, 1]) {
    unwrap(manual.act('pack', value))
    const brain = compileBehavior(parse(stringify(behavior('Crate', perform('pack', value)))), plan)
    const choice = unwrap(brain.connect(controlled.run).step())
    assert.equal(choice.attempts[0].value, value)
    assert.deepEqual(controlled.run.snapshot(), manual.run.snapshot())
  }
  for (const [command, value] of [
    ['pack', 1.5],
    ['pack', 9],
    ['restock', 0],
  ] as const) {
    const result = compileBehaviorResult(behavior('Crate', perform(command, value)), plan)
    assert.ok(!result.ok)
    assert.deepEqual(result.error.path, ['root', 'value'])
    assert.equal(result.error.code, 'behavior.argument')
  }
  manual.run.dispose()
  controlled.run.dispose()
})

test('A sweep checks its input before sampling contact geometry and passes the approved value to the hit entity', () => {
  const plan = compileDomain(
    domain(
      crate,
      sphere('Crate', [ref('Crate', 'amount'), 0, 4], 1),
      sweep('tag', 'load', { from: [0, 0, 0], to: [0, 0, 5], input: integerInput(1, 3) }),
    ),
  )
  const { run } = plan.create()
  let samples = 0
  const { act } = plan.connect({
    read: (ref) => {
      samples++
      return run.read(ref)
    },
    trySend: run.trySend.bind(run),
  })
  assert.ok(!act('tag', -1).ok)
  assert.equal(samples, 0)
  assert.equal(unwrap(act('tag', 3)).contact?.entity, 'Crate')
  assert.equal(run.read(amount), 3)
  assert.equal(samples, 1)
  run.dispose()
})
