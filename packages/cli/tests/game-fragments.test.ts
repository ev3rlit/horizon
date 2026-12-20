import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  catalog,
  compileGame,
  compileGameResult,
  component,
  entity,
  game,
  gameResult,
  override,
  ref,
  relation,
  relationType,
  values,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'
import { fragment } from './fragments.js'

const book = catalog({
  format: 'everlight.game-data/1',
  schemaVersion: 1,
  collections: { ItemDefinition: { key: ['id'], rows: [0], indexes: [] } },
  rows: [{ id: 'sword', slots: ['mainHand'] }],
  links: [],
})
const equipped = relationType('Equipped', [], ['Stock'], {
  fields: { slot: { type: 'enum', choices: ['mainHand', 'offHand'] } },
  constraints: [{ kind: 'allows', key: 'slot', asset: ref('Stock', ['definition']), property: 'slots' }],
})
const stock = component('Stock', {
  type: 'struct',
  fields: { definition: { type: 'asset', collection: 'ItemDefinition', version: 1, immutable: true } },
})
const sword = entity('Sword', stock, values(stock, { definition: 'sword' }))
const owner = entity('A', relation(equipped, 'Sword', { slot: 'mainHand' }))
const create = ['create', 'game', '--stdin']
const compose = ['compose', 'game', '-f', 'part.json', '--with', '-']

test('publish a composable game fragment before a referenced asset type has any placement', async (t) => {
  const { run, dir, content } = await opening(t)
  const parts = [book, equipped]
  const incomplete = game(...parts)
  const failed = compileGameResult(incomplete)
  assert.equal(failed.ok, false)
  assert.equal(failed.error.code, 'relation.asset')
  assert.deepEqual((await run(create, 1, parts)).error, failed.error)
  const shared = (await run([...create, '--fragment', '--read-only'], 0, parts)).value
  assert.deepEqual(shared, incomplete)
  await writeFile(join(dir, 'part.json'), JSON.stringify(shared))
  const rejected = await run(['create', 'session', 'summit', '-f', 'part.json'], 1)
  assert.deepEqual(rejected.error, failed.error)
  await assert.rejects(content(), { code: 'ENOENT' })
  const staged = await fragment([...compose, '--fragment'], { 'part.json': shared, '-': owner })
  assert.deepEqual(staged, game(incomplete, owner))
  const expected = compileGame(game(incomplete, owner, sword)).ir
  assert.deepEqual(await fragment(compose, { 'part.json': staged, '-': sword }), expected)
  assert.deepEqual((await run(compose, 0, [owner, sword])).value, expected)
})

test('fragment mode still enforces assembly conflicts and only defers linking', async (t) => {
  const { run, dir } = await opening(t)
  const base = game(book, equipped, owner)
  await writeFile(join(dir, 'part.json'), JSON.stringify(base))
  const replace = ['override', 'game', '-f', 'part.json', '--with', '-', '--fragment']
  const moved = entity('A', relation(equipped, 'Sword', { slot: 'offHand' }))
  const piece = (await run(replace, 0, moved)).value
  assert.deepEqual(piece, game(base, override(moved)))
  const invalid = compileGameResult(game(piece, sword))
  assert.equal(invalid.ok, false)
  assert.deepEqual((await run(create, 1, [piece, sword])).error, invalid.error)
  const absent = entity('Missing')
  const miss = gameResult(base, override(absent))
  assert.equal(miss.ok, false)
  const rejected = await run(replace, 1, absent)
  assert.deepEqual(rejected.error, miss.error)
  assert.deepEqual(rejected.locations[0].source, ['id'])
  const malformed = await run([...create, '--fragment'], 1, { ...sword, id: 'bad.id' })
  assert.equal(malformed.locations[0].file, '-')
})
