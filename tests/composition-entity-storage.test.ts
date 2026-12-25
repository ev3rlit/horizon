import assert from 'node:assert/strict'
import test from 'node:test'
import { array, map } from '../packages/engine/src/collections.js'
import {
  batch,
  component,
  despawn,
  detach,
  entity,
  game,
  values,
  compileGame,
  message,
  ref,
  restoreGame,
  store,
  spawn,
  targeted,
  event,
  when,
  increment,
  type DataValue,
} from '../packages/engine/src/composition/index.js'

const Player = component('Player', { type: 'tag' })
const Profile = component('Profile', {
  type: 'struct',
  fields: {
    handle: { type: 'string', minLength: 2, immutable: true },
    active: { type: 'boolean', default: false },
    title: { type: 'string', optional: true, nullable: true },
    role: { type: 'enum', choices: ['Mage', 'Guard'], default: 'Guard' },
    mentor: { type: 'entity', requires: ['Player'], optional: true, nullable: true },
    shortcuts: map(
      { type: 'integer' },
      { type: 'string' },
      { uniqueValues: true, default: [], maxLength: 2 },
    ),
    stacks: array(
      {
        type: 'struct',
        fields: { item: { type: 'string' }, quantity: { type: 'integer', min: 1, max: 99 } },
      },
      { uniqueBy: 'item', maxLength: 2, default: [] },
    ),
    score: { type: 'integer', min: 0, max: 1, default: 1 },
  },
})
const member = (id: string) =>
  entity(
    id,
    Player,
    Profile,
    values(Profile, { handle: id }),
    when(targeted(event('earn')), increment(ref('Profile', ['score']), 1)),
  )
const team = game(member('Ivy'), member('Zed'), entity('Box', component('Mass', 10)))
const field = (path: string) => ref('Ivy', 'Profile', path)

test('a typed non-numeric edit is independent of initial values, other sessions and caller-owned data', () => {
  const plan = compileGame(team),
    run = plan.create(),
    other = plan.create()
  const items = [{ item: 'ore', quantity: 2 }]
  assert.ok(
    run.edit(
      store(field('title'), null),
      store(field('active'), true),
      store(field('role'), 'Mage'),
      store(field('mentor'), 'Zed'),
      store(field('shortcuts'), [
        [9, 'dash'],
        [1, 'jump'],
      ]),
      store(field('stacks'), items),
    ).ok,
  )
  items[0].quantity = 3
  assert.equal(run.value(field('active')), true)
  assert.equal(other.value(field('active')), false)
  assert.equal(run.value(field('title')), null)
  assert.equal(other.value(field('title')), undefined)
  assert.equal(run.value(ref('Zed', 'Profile', 'role')), 'Guard')
  assert.equal(run.value(field('role')), 'Mage')
  assert.deepEqual(run.value(field('shortcuts')), [
    [1, 'jump'],
    [9, 'dash'],
  ])
  assert.deepEqual(run.value(field('stacks')), [{ item: 'ore', quantity: 2 }])
  assert.ok(Object.isFrozen(run.value(field('stacks'))))
  assert.deepEqual(run.ir, plan.ir)
  assert.deepEqual(plan.fields('Ivy').find((f) => f.ref.path?.[0] === 'stacks')?.initial, [])
  const saved = JSON.parse(JSON.stringify(run.snapshot()))
  const restored = restoreGame(saved)
  assert.deepEqual(restored.snapshot(), saved)
  assert.ok(!restored.edit(despawn('Zed')).ok)
  assert.ok(restored.edit(store(field('mentor'), null), despawn('Zed')).ok)
  assert.equal(restored.value(field('mentor')), null)
  assert.equal(restored.value(field('role')), 'Mage')
  assert.equal(run.value(field('mentor')), 'Zed')
  assert.ok(run.edit(despawn('Ivy'), spawn(member('Ivy'))).ok)
  assert.equal(run.value(field('role')), 'Guard')
  assert.deepEqual(run.value(field('stacks')), [])
  assert.equal(run.value(field('title')), undefined)
})

test('bad keys, missing targets, immutable and invalid mixed writes leave no changes or emitted events', () => {
  const plan = compileGame(team),
    run = plan.create()
  const before = run.snapshot()
  for (const [path, value] of [
    ['unknown', 1],
    ['handle', 'changed'],
    ['role', 'Captain'],
    ['active', 1],
    ['mentor', 'Box'],
    ['mentor', 'missing'],
    ['score', 0],
    [
      'shortcuts',
      [
        [1, 'a'],
        [1, 'b'],
      ],
    ],
    [
      'shortcuts',
      [
        [1, 'a'],
        [2, 'a'],
      ],
    ],
    [
      'shortcuts',
      [
        [1, 'a'],
        [2, 'b'],
        [3, 'c'],
      ],
    ],
    ['stacks', [{ item: 'ore', quantity: 100 }]],
    [
      'stacks',
      [
        { item: 'ore', quantity: 1 },
        { item: 'ore', quantity: 2 },
      ],
    ],
  ] as [string, DataValue][]) {
    const result = run.edit(store(field('title'), 'pending'), store(field(path), value))
    assert.ok(!result.ok, path)
    assert.deepEqual(run.snapshot(), before)
  }
  const refused = run.edit(store(field('role'), 'Mage'), batch(message('earn', 1, 'Ivy')))
  assert.ok(!refused.ok)
  assert.equal(refused.error.context?.committed, false)
  assert.deepEqual(run.snapshot(), before)
  assert.ok(run.edit(store(field('mentor'), 'Zed')).ok)
  assert.ok(!run.edit(detach('Zed', 'Player')).ok)
  const saved = structuredClone(run.snapshot())
  for (const data of [
    [...saved.data!, ...saved.data!],
    [{ target: field('handle'), value: 'hacked' }],
    [{ target: field('mentor'), value: 'Box' }],
  ])
    assert.equal(plan.tryRestore({ ...saved, data }).ok, false)
  assert.equal(run.value(field('mentor')), 'Zed')
})

test('invalid stored defaults and hidden template values fail even when placements override them', () => {
  for (const Role of [
    component('Role', { type: 'enum', choices: ['Guard'], default: 'Wizard' }),
    component('Role', { type: 'enum', choices: ['Guard', 'Guard'] }),
  ])
    assert.throws(() => compileGame(game(entity('A', Role, values(Role, 'Guard')))))
  const Role = component('Role', { type: 'enum', choices: ['Guard'] })
  const Base = entity('Base', Role, values(Role, 'Wizard'))
  assert.throws(() => compileGame(game(entity('A', Base, values(Role, 'Guard')))))
  const invalidType = component('Inventory', array({ type: 'integer', min: 3, max: 1 }, { default: [] }))
  assert.throws(() => compileGame(game(entity('A', invalidType))))
})
