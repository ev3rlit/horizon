import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  compileGame,
  compileGameResult,
  component,
  entity,
  game,
  relation,
  relationType,
  ref,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'

const storage = component('Storage', { type: 'tag' })
const stock = component('Stock', { type: 'tag' })
const contains = relationType('Contains', ['Storage'], ['Stock'], {
  inverse: 'inventory',
  incoming: { max: 1 },
  owned: true,
  onSourceDelete: 'cascade',
  onTargetDelete: 'detach',
})
const asset = ref('Stock', ['definition'])
const equipped = relationType('Equipped', ['Storage'], ['Stock'], {
  inverse: 'wearer',
  incoming: { max: 1 },
  unique: [['source', 'slot']],
  onSourceDelete: 'detach',
  onTargetDelete: 'detach',
  fields: { slot: { type: 'enum', choices: ['head', 'mainHand', 'offHand'] } },
  constraints: [
    { kind: 'requires', relation: 'Contains' },
    { kind: 'allows', key: 'slot', asset, property: 'slots' },
    { kind: 'excludes', asset, property: 'hands', equals: 2, where: { slot: 'offHand' } },
  ],
})
const role = [
  'create',
  'relation-type',
  'Contains',
  '--from',
  '["Storage"]',
  '--to',
  '["Stock"]',
  '--inverse',
  'inventory',
  '--incoming',
  '{"max":1}',
  '--owned',
  '--on-source-delete',
  'cascade',
  '--on-target-delete',
  'detach',
]
const sword = ['create', 'relation', 'Contains', '--to', 'Sword']
const file = ['-f', 'inventory.json']
const owner = entity('Rowan', storage, relation(contains, 'Sword'))
const item = entity('Sword', stock)

test('declare an owning role and a placed link, then reuse both in another game', async (t) => {
  const { run, dir } = await opening(t)
  const type = (await run(role)).value
  const link = (await run(sword)).value
  assert.deepEqual(type, contains)
  assert.deepEqual(link, relation(contains, 'Sword'))
  await writeFile(
    join(dir, 'player.json'),
    JSON.stringify((await run(['create', 'entity', 'Rowan'])).value),
  )
  const placed = (
    await run(['compose', 'entity', 'Rowan', '-f', 'player.json', '--with', '-'], 0, [storage, link])
  ).value
  assert.deepEqual(placed, owner)
  const ir = (await run(['create', 'game', '--stdin'], 0, [placed, item, type])).value
  const plan = compileGame(game(owner, item, contains))
  assert.deepEqual(ir, plan.ir)
  await writeFile(join(dir, 'inventory.json'), JSON.stringify(ir))
  assert.deepEqual((await run(['get', 'relation-types', ...file])).value, {
    matched: 1,
    items: [contains],
  })
  const exported = (await run(['export', 'relation-type', 'Contains', ...file])).value
  const held = (
    await run(['export', 'relation', 'Contains', '--from', 'Rowan', '--to', 'Sword', ...file])
  ).value
  assert.deepEqual([exported, held], [type, link])
  const reuse = (
    await run(['create', 'game', '--stdin'], 0, [entity('Mira', storage, held), item, exported])
  ).value
  assert.deepEqual(
    reuse,
    compileGame(game(entity('Mira', storage, relation(contains, 'Sword')), item, contains)).ir,
  )
})

test('equipment includes typed metadata, uniqueness and all three stock constraints', async (t) => {
  const { run } = await opening(t)
  const args = [
    'create',
    'relation-type',
    'Equipped',
    '--from',
    '["Storage"]',
    '--to',
    '["Stock"]',
    '--inverse',
    'wearer',
    '--incoming',
    '{"max":1}',
    '--fields',
    JSON.stringify(equipped.fields),
    '--unique',
    JSON.stringify(equipped.unique),
    '--on-source-delete',
    'detach',
    '--on-target-delete',
    'detach',
    '--constraints',
    JSON.stringify(equipped.constraints),
  ]
  assert.deepEqual((await run(args)).value, equipped)
  assert.deepEqual(
    (await run(['create', 'relation', 'Equipped', '--to', 'Sword', '--fields', '{"slot":"mainHand"}']))
      .value,
    relation(equipped, 'Sword', { slot: 'mainHand' }),
  )
})

test('list effective edge fields in declaration order and export only what was authored', async (t) => {
  const { run, dir, session } = await opening(t)
  const role = relationType('Trained', [], [], {
    inverse: 'trainees',
    fields: { level: { type: 'integer', min: 0, default: 1 } },
  })
  const skill = relation(role, 'Sailing')
  const gear = game(
    role,
    entity('Sailing'),
    entity('Rowan', skill),
    entity('Mira', relation(role, 'Sailing', { level: 2 })),
  )
  await writeFile(join(dir, 'inventory.json'), JSON.stringify(gear))
  const edges = compileGame(gear).graph.relations
  assert.deepEqual(
    (await run(['get', 'relations', ...file, '--to', 'Sailing', '--offset', '1'])).value,
    { matched: 2, items: [edges[1]] },
  )
  assert.deepEqual(
    (await run(['get', 'relations', ...file, '--from', 'Rowan', '--relation', 'Trained'])).value,
    { matched: 1, items: [edges[0]] },
  )
  assert.deepEqual(edges[0].fields, { level: 1 })
  assert.deepEqual((await run(['get', 'relations', ...file, '--to', 'Rowan'])).value, {
    matched: 0,
    items: [],
  })
  assert.equal(
    (await run(['get', 'relations', ...file, '--relation', 'trainees'], 1)).error.code,
    'relation.missing',
  )
  for (const side of ['--from', '--to']) {
    const missing = await run(['get', 'relations', ...file, side, 'Nobody'], 1)
    assert.equal(missing.error.code, 'entity.missing')
    assert.deepEqual(missing.error.path, ['arguments', side.slice(2)])
  }
  const one = ['export', 'relation', 'Trained', '--from', 'Rowan', '--to', 'Sailing']
  assert.deepEqual((await run([...one, ...file])).value, skill)
  const start = (await run(['create', 'session', 'summit', ...file])).value
  const view = (await run(['get', 'relations', ...session])).value
  assert.deepEqual(view.items, edges)
  assert.equal(view.session.revision, start.revision)
  assert.deepEqual((await run([...one, ...session])).value, skill)
  assert.equal(
    (await run(['export', 'relation-type', 'Missing', ...file], 1)).error.code,
    'relation.missing',
  )
  assert.equal(
    (await run(['export', 'relation', 'Trained', '--from', 'Rowan', '--to', 'Mira', ...file], 1)).error
      .code,
    'relation.missing',
  )
})

test('mistyped role options fail before use and cross-entity conflicts remain engine diagnostics', async (t) => {
  const { run } = await opening(t)
  for (const args of [
    [...role, '--outgoing', '{"max":-1}'],
    [...role, '--unique', '[[]]'],
    [...role, '--constraints', '[{"kind":"ignored"}]'],
    [...sword, '--fields', '[]'],
  ])
    assert.ok(!(await run(args, 1)).ok)
  const rival = entity('Mira', storage, relation(contains, 'Sword'))
  const result = await run(['create', 'game', '--stdin'], 1, [contains, owner, item, rival])
  const expected = compileGameResult(game(contains, owner, item, rival))
  assert.equal(expected.ok, false)
  assert.deepEqual(result.error, expected.error)
  assert.equal(result.error.code, 'relation.owned')
})
