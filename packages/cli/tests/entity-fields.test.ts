import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  compileGame,
  component,
  entity,
  game,
  ref,
  referenceSchema,
} from '../../../src/engine/composition/index.js'
import { languageTools } from '../../../src/engine/language/index.js'
import { entityQuerySchema } from '../src/query.js'
import { fragment, invokeFragment } from './fragments.js'
const name = 'encounter.game.json'
const encounter = JSON.parse(
  readFileSync(
    new URL(
      '../../../docs/features/entity-modeling-language/examples/character/encounter.game.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
const target = ref('Rowan', 'Health', 'current')
test('predicates, ordering and projections use the field token limits of an engine reference', () => {
  for (const path of [['current'], Array(32).fill('x'), Array(33).fill('x'), ['a.b'], [''], []]) {
    const address = { component: 'Health', path }
    const expected = referenceSchema.safeParse({ kind: 'ref', ...address }).success
    for (const query of [
      { where: [{ ...address, op: '>', value: 0 }] },
      { sort: { ...address, order: 'asc' } },
      { select: [address] },
    ])
      assert.equal(entityQuerySchema.safeParse(query).success, expected, JSON.stringify(query))
  }
  assert.ok(entityQuerySchema.safeParse({ select: ['Mass'] }).success)
  assert.ok(!entityQuerySchema.safeParse({ select: [{ component: 'Mass' }] }).success)
})

test('a numeric component and an inherited field expose the same source contract', async () => {
  const stone = game(entity('Stone', component('mass', 10)))
  const source = compileGame(stone).sourceOf(ref('Stone', 'mass'))
  const result = await fragment(['explain', 'component', 'Stone.mass', '-f', name], { [name]: stone })
  assert.deepEqual((result as { source: unknown }).source, source)
})

test('game edits and explanations share source positions with the plan', async () => {
  const source = compileGame(encounter)
  const saved = source.create()
  const explained = await fragment(['explain', 'component', 'Rowan.Health.current', '-f', name], {
    [name]: encounter,
  })
  assert.deepEqual((explained as { source: unknown }).source, source.sourceOf(target))
  for (const edit of [
    { target, value: 110 },
    { target, value: 130, template: 'Elite' },
  ]) {
    const revised = await fragment(['edit', 'game', '-f', name, '--with', '-'], {
      [name]: encounter,
      '-': edit,
    })
    assert.deepEqual(revised, source.withInitial(edit).ir)
    assert.equal(saved.read(target), 120)
  }
  const bad = await invokeFragment(['edit', 'game', '-f', name, '--with', '-'], {
    [name]: encounter,
    '-': { target: ref('Rowan', 'Health', 'ratio'), value: 1 },
  })
  assert.ok(!bad.ok && bad.error.code === 'field.readOnly')
})
test('CLI and language service agree on the exact unknown token, owner and number of affected placements', async () => {
  const text = JSON.stringify(encounter)
  const at = text.indexOf('current', text.lastIndexOf('Damaged'))
  const broken = text.slice(0, at) + 'curent' + text.slice(at + 7)
  const result = await invokeFragment(['validate', 'game', '-f', name], { [name]: JSON.parse(broken) })
  assert.ok(!result.ok)
  const errors = languageTools().diagnostics({ name, format: 'json', text: broken })
  assert.deepEqual(result.locations, errors)
  assert.deepEqual(errors[0].path.slice(-2), ['path', 0])
  assert.equal(errors[0].reference?.affected, 3)
  assert.equal(errors[0].reference?.examples[0].subject, 'Rowan.Health.curent')
})
