import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  entity,
  values,
  game,
  compileGame,
  ref,
  divide,
  type ValueType,
} from '../../../src/engine/composition/index.js'
import { fragment, invokeFragment } from './fragments.js'

const health: ValueType = {
  type: 'struct',
  fields: {
    current: { type: 'number', min: 0, default: 100 },
    maximum: { type: 'number', exclusiveMin: 0, default: 100 },
    ratio: { type: 'number', computed: divide(ref('Health', ['current']), ref('Health', ['maximum'])) },
  },
}
const initial = (id: string, value: unknown) =>
  fragment(['create', 'values', id, '--stdin'], { '-': value })
const column = (id: string, type: ValueType) =>
  fragment(['create', 'component', id, '--type', '-'], { '-': type })
const extend = (id: string, base: unknown, parts: unknown) =>
  fragment(['compose', 'entity', id, '-f', 'base.json', '--with', '-'], {
    'base.json': base,
    '-': parts,
  })
test('Character supplies one Health type, Elite supplies defaults and Rowan supplies only current', async () => {
  const data = await column('Health', health)
  const ready = await column('Ready', { type: 'tag' })
  const character = await extend('Character', entity('Character'), [data, ready])
  const shared = await initial('Health', { current: 150, maximum: 150 })
  const elite = await extend('Elite', character, shared)
  const rowan = await extend('Rowan', elite, await initial('Health', { current: 120 }))
  const mira = await extend('Mira', elite, [])
  const Health = component('Health', health)
  const Character = entity('Character', Health, component('Ready', { type: 'tag' }))
  const Elite = entity('Elite', Character, values(Health, { current: 150, maximum: 150 }))
  const Rowan = entity('Rowan', Elite, values(Health, { current: 120 }))
  const Mira = entity('Mira', Elite)
  assert.deepEqual([data, character, elite, rowan, mira], [Health, Character, Elite, Rowan, Mira])
  const result = await fragment(['create', 'game', '--stdin'], { '-': [rowan, mira] })
  assert.deepEqual(result, game(Rowan, Mira))
  const sim = compileGame(result).create()
  assert.deepEqual(sim.query('Health'), ['Rowan', 'Mira'])
  assert.deepEqual(sim.query('Ready'), ['Rowan', 'Mira'])
  for (const [id, expected] of [
    ['Rowan', [120, 150, 0.8]],
    ['Mira', [150, 150, 1]],
  ] as const)
    assert.deepEqual(
      ['current', 'maximum', 'ratio'].map((field) => sim.read(ref(id, 'Health', field))),
      expected,
    )
})
test('entity composition accepts an incomplete typed fragment, and linking demands its value only at placement', async () => {
  const kg = await column('Mass', { type: 'number', unit: 'kg', exclusiveMin: 0 })
  const rock = await extend('Rock', entity('Rock'), kg)
  const doc = await fragment(['validate', 'entity', '--pass-through', '--stdin'], { '-': rock })
  assert.deepEqual(doc, rock)
  const create = ['create', 'game', '--stdin']
  const missing = await invokeFragment(create, { '-': rock })
  assert.ok(!missing.ok)
  assert.equal(missing.error.code, 'component.input')
  const stone = await extend('Stone', rock, await initial('Mass', 10))
  const plan = compileGame(await fragment(create, { '-': stone }))
  assert.deepEqual(plan.create().query('Mass'), ['Stone'])
  assert.equal(plan.create().read(ref('Stone', 'Mass')), 10)
})
