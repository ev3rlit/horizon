import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  game,
  compileGame,
  compileGameResult,
  records,
  restoreGame,
} from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  impact,
  deriveAbility,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'
const data = records(
  'Inventory',
  1,
  z.strictObject({
    items: z.array(z.strictObject({ id: z.int().positive(), count: z.int().nonnegative() })),
    seed: z.int(),
  }),
)
const start = { items: [{ id: 1, count: 2 }], seed: 1 }
const clone = (value: unknown) => JSON.parse(JSON.stringify(value))
const ok = <T>(result: Result<T>) => {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    assert.fail(JSON.stringify(result))
  return result.value
}
const extended = deriveAbility(
  impact,
  { kind: 'Ability', id: 'Impact' },
  'Recoil',
  { op: 'replace', path: ['implementation', 'parameters', 'steps', 0, 'to'], value: 'owner' },
  { op: 'replace', path: ['requiresTarget'], value: false },
)
const fragment = gameplay({
  ...extended,
  definitions: [...extended.definitions, attributeSet('Life', { id: 'Health', base: 30, min: 0 })],
  actors: [
    { id: 'Archer', attributes: ['Life'], grants: ['Impact', 'Recoil'] },
    { id: 'Tower', attributes: ['Life'] },
  ],
})
const module = AbilityRuntime.processor(),
  options = { processors: [module, data] }
test('variable-length records and cast handles branch together; rollback rejects corrupt tables', () => {
  const source = game(data.declare(start), fragment)
  assert.equal(compileGameResult(source, { processors: [module] }).ok, false)
  const plan = compileGame(source, options),
    a = plan.create(),
    b = plan.create()
  const x = a.processor(data)
  x.items.push({ id: 2, count: 3 })
  const saved = clone(a.snapshot())
  const c = restoreGame(saved, {}, options)
  assert.deepEqual(c.processor(data), x)
  assert.deepEqual(b.processor(data), start)
  x.items[0].count = -2
  assert.equal(a.trySnapshot().ok, false)
  assert.equal(a.rollback(saved).ok, true)
  x.items.length = 0
  assert.deepEqual(a.processor(data), c.processor(data))
  saved.processors[0].state.items[0].count = -3
  assert.equal(a.rollback(saved).ok, false)
  assert.deepEqual(a.processor(data), c.processor(data))
  for (const sim of [a, b, c]) sim.dispose()
})
test('a contact, a self-directed derivative and a shield share exactly one damage declaration', () => {
  const run = compileGame(fragment, options).create(),
    api = run.processor(module)
  const owner = api.actor('Archer'),
    target = api.actor('Tower')
  const [hit, recoil] = owner.snapshot().abilities
  const immune = ok(target.addTag('State.Invulnerable'))
  const args = { setByCaller: { 'Impact.Change': -6 } }
  assert.equal(owner.tryActivate(hit.handle, target, args).status, 'Rejected')
  ok(target.removeTag(immune))
  ok(owner.tryActivate(hit.handle, target, args))
  assert.equal(target.read('Health'), 24)
  ok(owner.tryActivate(recoil.handle, undefined, args))
  assert.equal(owner.read('Health'), 24)
  ok(owner.tryActivate(hit.handle, target, { setByCaller: { 'Impact.Change': 100 } }))
  assert.equal(target.read('Health'), 24)
  run.dispose()
})
