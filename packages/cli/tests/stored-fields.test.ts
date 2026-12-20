import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  component,
  compileGame,
  entity,
  game,
  ref,
  values,
} from '../../../src/engine/composition/index.js'
import { project } from './sessions.js'
import { cli } from './process.js'

const Stock = component('Stock', {
  type: 'struct',
  fields: {
    quantity: { type: 'integer', min: 1, default: 1 },
    labels: { type: 'map', key: { type: 'string' }, value: { type: 'string' }, default: [] },
    modifiers: {
      type: 'array',
      element: {
        type: 'struct',
        fields: {
          name: { type: 'string' },
          amount: { type: 'number' },
        },
      },
      default: [],
    },
    info: {
      type: 'struct',
      fields: {
        category: { type: 'enum', choices: ['metal', 'cloth'] },
        owner: { type: 'entity', requires: ['Merchant'] },
        sealed: { type: 'boolean', default: false },
        missing: { type: 'string', optional: true },
        note: { type: 'string', nullable: true },
      },
    },
  },
})
const Stocked = entity(
  'Stocked',
  Stock,
  values(Stock, { info: { owner: 'Mira', category: 'metal', note: null } }),
)
const item = entity(
  'Axe',
  Stocked,
  values(Stock, {
    labels: [
      ['rank', 'medium'],
      ['hue', 'gray'],
    ],
    modifiers: [{ name: 'power', amount: 2 }],
  }),
  component('Name', { type: 'string', default: 'Iron' }),
)
const store = game(entity('Mira', component('Merchant', { type: 'tag' })), item, entity('Ore', Stocked))
const expected = {
  'Stock.quantity': 1,
  'Stock.labels': [
    ['hue', 'gray'],
    ['rank', 'medium'],
  ],
  'Stock.modifiers': [{ name: 'power', amount: 2 }],
  'Stock.info.category': 'metal',
  'Stock.info.sealed': false,
  'Stock.info.owner': 'Mira',
  'Stock.info.note': null,
  Name: 'Iron',
}

test('inspect entity reads stored values, retaining null, false and canonical map order after restore', async (t) => {
  const { dir, call, session } = await project(t)
  await writeFile(join(dir, 'game.yaml'), JSON.stringify(store))
  call(['create', 'session', 'summit', '-f', 'game.yaml'])
  const view = call(['inspect', 'entity', 'Axe', ...session]).value
  assert.deepEqual(view.status.values, expected)
  assert.deepEqual(Object.keys(view.status.causes), ['Stock.quantity'])
  const run = compileGame(store).create()
  try {
    for (const [key, value] of Object.entries(expected)) {
      const [component, ...path] = key.split('.')
      assert.deepEqual(run.value(ref('Axe', component, ...path)), value)
    }
    assert.equal(run.value(ref('Axe', 'Stock', 'info', 'missing')), undefined)
    const list = call(['get', 'entities', ...session, '--with', 'Stock']).value.items
    assert.deepEqual(list[0], { id: 'Axe', values: expected })
    assert.deepEqual(list[1].values['Stock.modifiers'], [])
    assert.deepEqual(list[1].values['Stock.labels'], [])
    assert.equal(Object.hasOwn(list[1].values, 'Name'), false)
  } finally {
    run.dispose()
  }
})

test('projection can select non-numeric fields, while sort and comparison still require numeric columns', () => {
  const select = ['get', 'entities', '--stdin']
  const input = JSON.stringify(store)
  const items = cli(
    [...select, '--select', 'Stock.info.missing,Stock.info.sealed,Stock.info.note'],
    0,
    input,
  ).value.items
  assert.deepEqual(
    items,
    ['Axe', 'Ore'].map((id) => ({
      id,
      values: { 'Stock.info.sealed': false, 'Stock.info.note': null },
    })),
  )
  for (const pair of [
    ['--sort', 'Stock.info.sealed'],
    ['--where', 'Stock.info.owner > 0'],
    ['--select', 'Stock.modifiers.amount'],
  ]) {
    const bad = cli([...select, '--with', 'Merchant', ...pair], 1, input)
    assert.equal(bad.error.code, 'query.component')
  }
})

test('a field projection requires that field on the placement when component names are shared', () => {
  const input = JSON.stringify(
    game(
      entity('Plain', component('Stock', 3)),
      entity(
        'Nested',
        component('Stock', {
          type: 'struct',
          fields: {
            quantity: { type: 'integer', default: 9 },
            name: { type: 'string', default: 'Axe' },
          },
        }),
      ),
    ),
  )
  const get = (...args: string[]) => cli(['get', 'entities', '--stdin', ...args], 0, input).value.items
  const plain = { id: 'Plain', values: { Stock: 3 } }
  const nested = { id: 'Nested', values: { 'Stock.quantity': 9, 'Stock.name': 'Axe' } }
  assert.deepEqual(get('--select', 'Stock'), [plain, nested])
  assert.deepEqual(get('--select', 'Stock.name'), [{ id: 'Nested', values: { 'Stock.name': 'Axe' } }])
  assert.deepEqual(get('--sort', 'Stock.quantity'), [nested])
  assert.deepEqual(get('--where', 'Stock > 2'), [plain])
})

test('graph responses include the engine storage index without exposing it as numeric slots', () => {
  const plan = compileGame(store)
  const input = JSON.stringify(store)
  const shown = cli(['explain', 'game', '--stdin'], 0, input).value
  assert.deepEqual(shown, plan.graph)
  assert.deepEqual(shown.stored?.find((c) => c.component === 'Stock.labels')?.entities, ['Axe', 'Ore'])
  assert.deepEqual(
    shown.columns.map((c) => c.component),
    ['Stock.quantity'],
  )
  const executed = cli(['simulate', 'game', '--stdin', '--at', '1s'], 0, input).value
  assert.deepEqual(executed.graph, shown)
  const run = plan.create()
  try {
    run.advanceTo(1)
    assert.deepEqual(executed.state, run.inspect())
    assert.deepEqual(
      run
        .fields('Axe')
        .filter((f) => f.schema.type === 'map')
        .map((f) => f.ref),
      [ref('Axe', 'Stock', 'labels')],
    )
  } finally {
    run.dispose()
  }
})
