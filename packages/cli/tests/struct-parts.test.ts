import assert from 'node:assert/strict'
import test from 'node:test'
import {
  above,
  compileGame,
  constraint,
  divide,
  entity,
  event,
  increment,
  not,
  numeric,
  property,
  ref,
  struct,
  values,
  when,
} from '../../../src/engine/composition/index.js'
import { fragment, invokeFragment } from './fragments.js'

const create = ['create', 'struct', '--stdin']
const compose = ['compose', 'struct', '-f', 'base.json', '--with', '-']
const field = (id: string, schema: unknown) =>
  fragment(['create', 'property', id, '--stdin'], { '-': schema })
const amount = numeric({ type: 'number', min: 0, default: 100 })
const capacity = numeric({ type: 'number', exclusiveMin: 0, default: 100 })

test('property and struct results compose into independently linked Health and Mana types', async () => {
  async function resource(id: string) {
    const current = ref(id, ['current']),
      max = ref(id, ['maximum'])
    const derived = { type: 'number' as const, computed: divide(current, max) }
    const within = not(above(current, max))
    const base = await fragment([...create, '--condition', 'within.json'], {
      '-': [await field('maximum', capacity), await field('current', amount)],
      'within.json': within,
    })
    const ratio = await field('ratio', derived)
    const type = await fragment(compose, { 'base.json': base, '-': ratio })
    const expected = struct(
      property('current', amount),
      property('maximum', capacity),
      property('ratio', derived),
      constraint(within),
    )
    assert.deepEqual(type, expected)
    assert.deepEqual(await fragment(create, { '-': [ratio, base] }), expected)
    assert.deepEqual(await fragment(compose, { 'base.json': type, '-': [] }), expected)
    return type
  }
  const cost = await field('regeneration', { type: 'number', min: 0, default: 0 })
  const extra = await fragment(create, { '-': cost })
  const life = await fragment(compose, { 'base.json': await resource('Health'), '-': extra })
  const mana = await resource('Mana')
  const healthColumn = await fragment(['create', 'component', 'Health', '--type', '-'], { '-': life })
  const manaColumn = await fragment(['create', 'component', 'Mana', '--type', '-'], { '-': mana })
  const pay = when(event('pay'), increment(ref('Mana', ['current']), -25))
  const mage = await fragment(['compose', 'entity', 'Mage', '-f', 'mage.json', '--with', '-'], {
    'mage.json': entity('Mage'),
    '-': [healthColumn, manaColumn, pay],
  })
  const playable = await fragment(['create', 'game', '--stdin'], { '-': mage })
  const sim = compileGame(playable).create()
  sim.send('pay')
  assert.equal(sim.read(ref('Mage', 'Health', 'ratio')), 1)
  assert.equal(sim.read(ref('Mage', 'Mana', 'ratio')), 0.75)
  assert.equal(sim.read(ref('Mage', 'Health', 'regeneration')), 0)
  const invalid = await fragment(['compose', 'entity', 'Mage', '-f', 'mage.json', '--with', '-'], {
    'mage.json': mage,
    '-': values('Mana', { current: 101 }),
  })
  const failed = await invokeFragment(['create', 'game', '--stdin'], { '-': invalid })
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'component.constraint')
})

test('struct composition preserves constraint order and projects expansion conflicts back to both inputs', async () => {
  const item = property('current', amount)
  const refValue = ref('Health', ['current'])
  const first = above(refValue, 0),
    second = not(above(refValue, 100))
  const base = struct(item, constraint(first))
  const added = await fragment(['compose', 'struct', '-f', 'base.json', '--condition', '-'], {
    'base.json': base,
    '-': second,
  })
  assert.deepEqual(added, struct(item, constraint(first), constraint(second)))
  const props = await fragment(create, { '-': [constraint(second), item, constraint(first)] })
  assert.deepEqual(props, struct(item, constraint(second), constraint(first)))
  const other = struct(property('maximum', capacity), item)
  const repeated = await invokeFragment(compose, {
    'base.json': base,
    '-': [property('scale', amount), other],
  })
  assert.ok(!repeated.ok)
  assert.equal(repeated.error.code, 'field.duplicate')
  assert.deepEqual(
    repeated.locations?.map((x) => [x.file, x.source]),
    [
      ['-', [1, 'fields', 'current']],
      ['base.json', ['fields', 'current']],
    ],
  )
  const same = await invokeFragment(create, { '-': [item, item] })
  assert.ok(!same.ok)
  assert.deepEqual(
    same.locations?.map((x) => x.source),
    [
      [1, 'id'],
      [0, 'id'],
    ],
  )
  const nested = await field('vitals', base)
  assert.deepEqual(await fragment(create, { '-': nested }), struct(property('vitals', base)))
  const bad = await invokeFragment(['compose', 'struct', '--stdin', '--with', '-'], { '-': base })
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'input.conflict')
})
