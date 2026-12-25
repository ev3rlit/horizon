import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { spells as s } from '../../packages/engine/src/gameplay/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'

const ready = s.onEvent('Machine.Ready')
const recipe = s.ability(
  'Press',
  s.name('종이 만들기'),
  s.whileCasting(s.grantTag('Busy')),
  s.sequence(
    s.cue('Belt'),
    s.repeat(
      2,
      s.transaction(
        s.pay(s.cost('Stock', 3)),
        s.race(s.parallel(ready, s.after(s.seconds(1))), s.interrupt(s.onTag('Blocked'))),
        s.onInterrupt(s.refund(s.currentPayment())),
        s.change(s.self(), 'Paper', 1),
      ),
    ),
    s.apply(s.self(), s.effect('Wet', s.duration(s.seconds(2)), s.grantTag('Drying'))),
  ),
)
test('structured fragments survive JSON, YAML and schema export without functions or aliases', () => {
  for (const source of [recipe, JSON.parse(JSON.stringify(recipe)), parse(stringify(recipe))]) {
    const result = s.read(source)
    assert.deepEqual(result, recipe)
    assert.ok(result !== source && Object.isFrozen(result))
    assert.ok(result.kind === 'ability' && Object.isFrozen(result.steps[0]))
  }
  assert.ok(Object.isFrozen(ready.until))
  const data = z.toJSONSchema(s.schema)
  assert.ok(JSON.stringify(data).includes('transaction'))
  const input = { kind: 'tag', tag: 'Heating' } as const
  const step = s.wait(input)
  assert.ok(!Object.isFrozen(input))
  assert.notEqual(step.until, input)
})
test('the plain-data boundary rejects executable, cyclic, sparse or overly deep sources before schema recursion', () => {
  let inspected = false
  const bad = {
    get title() {
      inspected = true
      return 'forbidden'
    },
  }
  assert.throws(() => s.read(bad), TypeError)
  assert.equal(inspected, false)
  assert.throws(() => s.read({ ...recipe, callback: () => {} }), TypeError)
  const cycle: unknown[] = []
  cycle.push(cycle)
  assert.throws(() => s.read(cycle), RangeError)
  assert.throws(() => s.read(new Array(100)), TypeError)
  let nested: unknown = ready
  for (let i = 0; i < 70; i++) nested = { kind: 'sequence', steps: [nested] }
  assert.throws(() => s.read({ ...recipe, steps: [nested] }), RangeError)
})
test('schema diagnostics point at exact time, tags, identifiers and unknown action fields', () => {
  const invalid = (input: unknown, ...path: (string | number)[]) =>
    assert.throws(
      () => s.read(input),
      (error) => {
        assert.ok(error instanceof EngineFault)
        assert.equal(error.data.code, 'schema.invalid')
        assert.deepEqual(error.path, path)
        return true
      },
    )
  invalid({ ...recipe, id: 'Not a key' }, 'id')
  invalid({ ...recipe, steps: [s.after(s.seconds(0.0000001))] }, 'steps', 0, 'until', 'seconds')
  invalid({ ...recipe, steps: [s.onTag('Enemy..Old')] }, 'steps', 0, 'until', 'tag')
  invalid({ ...recipe, steps: [{ ...ready, debug: true }] }, 'steps', 0)
  invalid({ ...recipe, steps: [s.repeat(0, ready)] }, 'steps', 0, 'count')
  invalid({ ...recipe, steps: [s.damage(s.target(), -1)] }, 'steps', 0, 'amount')
  invalid({ ...recipe, steps: [{ kind: 'race', steps: [ready] }] }, 'steps', 0, 'steps')
  invalid({ ...recipe, version: 42 }, 'version')
})
test('exported schemas are consumable by an independent JSON Schema validator', () => {
  const ajv = new Ajv2020({ strict: true })
  const validate = ajv.compile(s.schema.toJSONSchema())
  const edit = ajv.compile(s.editSchema.toJSONSchema())
  assert.equal(validate(serial(recipe)), true, ajv.errorsText(validate.errors))
  assert.equal(validate({ ...recipe, steps: [{ kind: 'sequence', steps: [] }] }), false)
  assert.equal(validate({ ...recipe, steps: [{ kind: 'damage', amount: 7 }] }), false)
  assert.equal(validate({ ...recipe, steps: [{ kind: 'cue', tag: 'Bell', debug: true }] }), false)
  assert.equal(edit(serial(s.modify(s.damage, s.multiply(1.5)))), true, ajv.errorsText(edit.errors))
  assert.equal(edit({ kind: 'remove', match: { kind: 'invalid' } }), false)
  assert.equal(edit({ kind: 'remove', match: { kind: 'step', step: 'damge' } }), false)
  for (const k of ['race', 'parallel', 'damage', 'transaction', 'named'] as const)
    assert.equal(edit(serial(s.remove(s.byStep(k)))), true)
  function serial(data: unknown) {
    return JSON.parse(JSON.stringify(data))
  }
})
test('authoring functions preserve their concrete node types for tooling', () => {
  const hit = s.damage(s.target(), 12)
  const pulse = s.repeat(3, s.after(s.milliseconds(200)), hit)
  assert.equal(pulse.count, 3)
  assert.equal(pulse.steps[1].kind, hit.kind)
  assert.equal(hit.amount, 12)
  assert.equal(s.damage(3).amount, 3)
  assert.equal(s.change('Coins', -1).delta, -1)
  assert.equal(s.after(s.seconds(1)).until.seconds, 1)
  assert.equal(s.onEvent('Hit').until.tag, 'Hit')
  assert.equal(s.modify(s.damage, s.multiply(1.5)).operation.factor, 1.5)
  assert.equal(s.replace(s.repeatCount(3), s.repeatCount(5)).value.count, 5)
  assert.equal(s.append(s.onComplete(hit)).steps[0].kind, 'damage')
})
test('serialized selectors reject misspelled steps where the edit is read', () => {
  const invalid = { kind: 'remove', match: { kind: 'step', step: 'damge' } }
  assert.throws(
    () => s.readEdit(invalid),
    (error) => {
      assert.ok(error instanceof EngineFault)
      assert.deepEqual(error.path, ['match', 'step'])
      return true
    },
  )
  const edit = s.modify(s.damage, s.multiply(1.5))
  assert.ok(Object.isFrozen(edit.operation) && Object.isFrozen(edit.match))
})
// Negative contracts compile along with regular consumers.
if (false) {
  // @ts-expect-error duration values use the engine's Seconds unit
  s.after(1)
  // @ts-expect-error a naked magnitude has no recipient
  s.ability('Bad', s.damage(3))
  // @ts-expect-error a periodic change does not accept a second destination
  s.every(s.seconds(1), s.damage(s.self(), 1))
  // @ts-expect-error the effect receives its destination from apply
  s.effect('Fire', s.damage(s.self(), 5))
  // @ts-expect-error the radius defines the recipient set
  s.explosion(s.radius(1), s.damage(s.target(), 3))
  // @ts-expect-error wait conditions remain immutable after narrowing
  s.after(s.seconds(1)).until.seconds = 5
  // @ts-expect-error nested steps are immutable as well
  s.repeat(2, ready).steps.push(ready)
  // @ts-expect-error edit operations are frozen along with the selection
  s.modify(s.damage, s.multiply(1.5)).operation.factor = 2
  // @ts-expect-error the appended block cannot be changed through the edit
  s.append(s.onComplete(ready)).steps.push(ready)
  // @ts-expect-error selectors name actual step kinds
  s.byStep('damge')
  // @ts-expect-error a missing payment cannot be silently inferred
  s.transaction(ready, s.change(s.self(), 'Time', 2))
  // @ts-expect-error a race requires at least two arms
  s.race(ready)
  // @ts-expect-error an onInterrupt clause has meaning only within a transaction
  s.sequence(s.onInterrupt(s.refund(s.currentPayment())))
}
