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
  increment,
  when,
  targeted,
  event,
} from '../../../src/engine/composition/index.js'
import { cli } from './process.js'
import { fragment } from './fragments.js'

const current = ref('Health', ['current'])
const maximum = ref('Health', ['maximum'])
const hp = component('Health', {
  type: 'struct',
  fields: {
    current: { type: 'number', default: 100 },
    maximum: { type: 'number', default: 100 },
    ratio: { type: 'number', computed: divide(current, maximum) },
    history: { type: 'struct', fields: { entry: { type: 'number', initialize: current } } },
  },
})
const character = entity(
  'Character',
  hp,
  component('Alive', { type: 'tag' }),
  when(targeted(event('strike')), increment(current, -20)),
)
const elite = entity('Elite', character, values(hp, { current: 150, maximum: 150 }))
const rowan = entity('Rowan', elite, values(hp, { current: 120 }))
const mira = entity('Mira', elite)
const rock = entity('Rock', component('Mass', { type: 'number', default: 10 }))
const party = game(rowan, mira, entity('Rowanalt', rock))
const input = JSON.stringify(party)

test('inspect entity selects its own field paths and causes, and leaves valueless tags in the spec', () => {
  const plan = compileGame(party)
  const state = plan.create().inspect()
  const body = cli(['inspect', 'entity', 'Rowan', '--stdin'], 0, input).value
  assert.deepEqual(body.status.values, {
    'Health.current': 120,
    'Health.maximum': 150,
    'Health.ratio': 0.8,
    'Health.history.entry': 120,
  })
  assert.deepEqual(body.spec, rowan)
  assert.ok(body.spec.components.some((c: { id: string }) => c.id === 'Alive'))
  assert.deepEqual(Object.keys(body.status.causes).sort(), Object.keys(body.status.values).sort())
  for (const key of Object.keys(body.status.values)) {
    assert.equal(body.status.causes[key], state.causes['Rowan.' + key])
    assert.equal(body.status.values[key], state.values['Rowan.' + key])
  }
  assert.deepEqual(cli(['inspect', 'entity', 'Rowanalt', '--stdin'], 0, input).value.status.values, {
    Mass: 10,
  })
})
test('the declared component list includes a single typed structure and a tag without unfolding their leaves', () => {
  const page = cli(['get', 'components', '--entity', 'Rowan', '--stdin'], 0, input).value
  assert.deepEqual(page, {
    matched: 2,
    items: ['Health', 'Alive'].map((component) => ({
      id: 'Rowan.' + component,
      entity: 'Rowan',
      component,
      kind: 'data',
      path: ['types', component],
    })),
  })
})

test('export brings only the selected bases and type definitions, so a placement and its members can be reused', async () => {
  const before = structuredClone(party)
  const extract = (kind: string, id: string) =>
    fragment(['export', kind, id, '--stdin', '--pass-through'], { '-': party })
  const exported = await extract('entity', 'Rowan')
  assert.deepEqual(exported, rowan)
  assert.deepEqual(await extract('component', 'Rowan.Health'), hp)
  assert.deepEqual(await extract('component', 'Rowan.Alive'), component('Alive', { type: 'tag' }))
  const fresh = await fragment(['create', 'game', '--stdin'], { '-': exported })
  assert.deepEqual(fresh, game(rowan))
  const sim = compileGame(fresh).create()
  assert.deepEqual(sim.query('Alive'), ['Rowan'])
  sim.send('strike', 1, 'Rowan')
  assert.equal(sim.read(ref('Rowan', 'Health', 'current')), 100)
  assert.equal(sim.read(ref('Rowan', 'Health', 'history', 'entry')), 120)
  assert.equal(sim.read(ref('Rowan', 'Health', 'ratio')), 100 / 150)
  assert.deepEqual(party, before)
})
