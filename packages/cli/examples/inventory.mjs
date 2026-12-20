import { declarations, printExample } from './authoring.mjs'
import { authorCharacter } from './encounter.mjs'

// Definitions are static. Only the explicitly placed items have mutable stock.
const definitions = {
  format: 'everlight.game-data/1',
  schemaVersion: 1,
  collections: {
    ItemDefinition: {
      key: ['id'],
      rows: [0, 1, 2, 3],
      indexes: [{ name: 'byHands', fields: ['hands'] }],
    },
  },
  rows: [
    { id: 'sword', slots: ['mainHand', 'offHand'], hands: 1 },
    { id: 'shield', slots: ['offHand'], hands: 1 },
    { id: 'axe', slots: ['mainHand'], hands: 2 },
    { id: 'ore', slots: [], hands: 0 },
  ],
  links: [],
}

export async function itemGames(run) {
  const { pipe, extend, template, initial } = declarations(run)
  const { character, current } = await authorCharacter(run)
  const json = JSON.stringify
  const field = (name, type) => pipe(['create', 'property', name, '--stdin'], type)
  const ref = (name, key) => run(['create', 'formula', 'ref', name, '--path', json([key])])
  const component = (name, type) => pipe(['create', 'component', name, '--type', '-'], type)
  const binary = (kind, op, left, right) =>
    run([kind === 'formula' ? 'compose' : 'create', kind, op, '--stdin', '--with', 'right.json'], {
      '-': left,
      'right.json': right,
    })
  const catalog = await pipe(['compile', 'catalog', '--stdin'], definitions)

  const modifier = await pipe(
    ['create', 'struct', '--stdin'],
    [await field('name', { type: 'string', minLength: 1 }), await field('amount', { type: 'number' })],
  )
  const modifiers = await pipe(
    ['create', 'array', '--stdin', '--default', '[]', '--max-length', '8', '--unique-by', 'name'],
    modifier,
  )
  const labels = await pipe(
    ['create', 'map', '--key', '{"type":"string"}', '--default', '[]', '--max-length', '4', '--stdin'],
    { type: 'string' },
  )
  const stock = await component(
    'Stock',
    await pipe(
      ['create', 'struct', '--stdin'],
      [
        await field('definition', {
          type: 'asset',
          collection: 'ItemDefinition',
          version: 1,
          immutable: true,
        }),
        await field('quantity', { type: 'integer', min: 1, max: 999, default: 1 }),
        await field('durability', { type: 'number', min: 0, max: 1, default: 1 }),
        await field('modifiers', modifiers),
        await field('labels', labels),
      ],
    ),
  )
  const transferred = await run(['create', 'trigger', 'event', 'transferred', '--target', 'required'])
  const notify = await pipe(
    ['create', 'effect', 'emit', 'Transferred', '--expression', '-'],
    await ref('Stock', 'quantity'),
  )
  const rule = await run(['create', 'rule', '--stdin', '--effects', 'notice.json'], {
    '-': transferred,
    'notice.json': notify,
  })

  const endpoints = [
    '--from',
    '["Storage"]',
    '--to',
    '["Stock"]',
    '--incoming',
    '{"max":1}',
    '--on-target-delete',
    'detach',
  ]
  const contains = await run([
    'create',
    'relation-type',
    'Contains',
    ...endpoints,
    '--inverse',
    'inventory',
    '--owned',
    '--on-source-delete',
    'cascade',
  ])
  const asset = await ref('Stock', 'definition')
  const equipped = await run([
    'create',
    'relation-type',
    'Equipped',
    ...endpoints,
    '--inverse',
    'wearer',
    '--on-source-delete',
    'detach',
    '--unique',
    '[["source","slot"]]',
    '--fields',
    json({ slot: { type: 'enum', choices: ['head', 'mainHand', 'offHand'] } }),
    '--constraints',
    json([
      { kind: 'requires', relation: 'Contains' },
      { kind: 'allows', key: 'slot', asset, property: 'slots' },
      { kind: 'excludes', asset, property: 'hands', equals: 2, where: { slot: 'offHand' } },
    ]),
  ])
  const roles = await pipe(['create', 'game', '--fragment', '--stdin'], [catalog, contains, equipped])

  const used = await run(['create', 'formula', 'count', 'Contains'])
  const capacity = await ref('Storage', 'capacity')
  const minus = await run(['create', 'formula', 'literal', '--value', '-1'])
  const remaining = await binary(
    'formula',
    'add',
    capacity,
    await binary('formula', 'multiply', minus, used),
  )
  const full = await binary('predicate', 'above', used, capacity)
  const valid = await pipe(['compose', 'predicate', 'not', '--stdin'], full)
  const space = await run(['create', 'struct', '--stdin', '--condition', 'valid.json'], {
    '-': [
      await field('capacity', { type: 'integer', min: 1 }),
      await field('usedSlots', { type: 'integer', computed: used }),
      await field('remaining', { type: 'integer', computed: remaining }),
    ],
    'valid.json': valid,
  })
  const storage = await component('Storage', space)

  const item = async (id, definition, quantity = 1) =>
    template(id, stock, await initial('Stock', { definition, quantity }), rule)
  const pack = async (id, capacity, ...links) =>
    extend(id, character, storage, await initial('Storage', { capacity }), ...links)
  const owns = (id) => run(['create', 'relation', 'Contains', '--to', id])
  const wears = (id, slot) =>
    run(['create', 'relation', 'Equipped', '--to', id, '--fields', json({ slot })])
  const place = (...parts) =>
    run(['compose', 'game', '--stdin', '--with', 'items.json'], { '-': roles, 'items.json': parts })
  return {
    pack,
    item,
    owns,
    wears,
    place,
    current,
    async inventory() {
      return place(
        await pack('A', 1, await owns('S'), await wears('S', 'mainHand')),
        await pack('B', 1, await owns('T')),
        await pack('C', 1),
        await item('S', 'sword'),
        await item('T', 'ore', 9),
      )
    },
    async equipment() {
      return place(
        await pack(
          'A',
          3,
          await owns('S'),
          await owns('Shield'),
          await owns('Axe'),
          await wears('Shield', 'offHand'),
        ),
        await pack('B', 1, await owns('Other')),
        await item('S', 'sword'),
        await item('Shield', 'shield'),
        await item('Axe', 'axe'),
        await item('Other', 'sword'),
      )
    },
  }
}

export async function authorInventory(run) {
  return (await itemGames(run)).inventory()
}

if (import.meta.main) await printExample(authorInventory)
