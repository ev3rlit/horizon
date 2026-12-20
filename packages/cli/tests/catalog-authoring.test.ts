import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  catalog,
  compileGame,
  compileGameResult,
  component,
  entity,
  game,
  gameResult,
  values,
} from '../../../src/engine/composition/index.js'
import { type Bundle, openCatalogs } from '../../../src/engine/game-data/index.js'
import { fragment, invokeFragment } from './fragments.js'
import { opening } from './model-session.js'
import { pin } from './sessions.js'

const data: Bundle = {
  format: 'everlight.game-data/1',
  schemaVersion: 1,
  rows: [
    { key: 'sword', hands: 1 },
    { key: 'axe', hands: 2 },
  ],
  collections: {
    ItemDefinition: { rows: [0, 1], key: ['key'], indexes: [{ name: 'byHands', fields: ['hands'] }] },
  },
  links: [],
}
const type = component('Definition', {
  type: 'asset',
  collection: 'ItemDefinition',
  version: 1,
  immutable: true,
})
const item = entity('S', type, values(type, 'sword'))
const build = ['compile', 'catalog', '--stdin']
const read = ['export', 'catalog']

test('a catalog compiles into the same game fragment as the engine without placing its indexed rows', async () => {
  const part = await fragment(build, { '-': data })
  assert.deepEqual(part, catalog(data))
  const value = await fragment(['compose', 'game', '-f', 'items.json', '--with', '-'], {
    'items.json': part,
    '-': item,
  })
  assert.deepEqual(value, compileGame(game(catalog(data), item)).ir)
  const back = await fragment([...read, '--stdin'], { '-': value })
  assert.deepEqual(back, data)
  const query = {
    select: { kind: 'index' as const, collection: 'ItemDefinition', index: 'byHands', key: [2] },
    follow: [],
  }
  const matches = await fragment(['query', 'catalog', '--data', 'items.json', '--stdin'], {
    'items.json': back,
    '-': query,
  })
  assert.deepEqual(matches, { schemaVersion: 1, query, items: openCatalogs(data).query(query) })
})

test('asset keys, catalog versions, conflicting definitions and duplicate keys keep engine errors', async (t) => {
  const { run, dir } = await opening(t)
  const duplicate = { ...data, rows: [data.rows[0], data.rows[0]] }
  const failure = compileGameResult(catalog(duplicate))
  assert.equal(failure.ok, false)
  assert.deepEqual((await run(build, 1, duplicate)).error, failure.error)
  const revised = { ...data, schemaVersion: 2 }
  const part = (await run(build, 0, revised)).value
  await writeFile(join(dir, 'updated.json'), JSON.stringify(part))
  const compose = ['compose', 'game', '-f', 'updated.json', '--with', '-']
  const conflict = gameResult(catalog(revised), catalog(data))
  assert.equal(conflict.ok, false)
  const rejected = await run(compose, 1, catalog(data))
  assert.deepEqual(rejected.error, conflict.error)
  assert.equal(rejected.locations[0].file, '-')
  for (const bundle of [revised, { ...data, rows: [{ key: 'shield', hands: 1 }, data.rows[1]] }]) {
    const expected = compileGameResult(game(catalog(bundle), item))
    assert.equal(expected.ok, false)
    const invalid = await run(['create', 'game', '--stdin'], 1, [catalog(bundle), item])
    assert.deepEqual(invalid.error, expected.error)
    assert.deepEqual(invalid.error.path, ['entities', 0, 'values', 'Definition'])
    assert.equal(invalid.locations[0].file, '-')
  }
  const missing = await run([...read, '--stdin'], 1, game(entity('Camp')))
  assert.equal(missing.error.code, 'catalog.missing')
})

test('an immutable catalog can be exported after the last instance is removed, without touching the session', async (t) => {
  const { dir, run, session, content } = await opening(t)
  const original = game(catalog(data), item, entity('Camp'))
  await writeFile(join(dir, 'game.json'), JSON.stringify(original))
  const first = (await run(['create', 'session', 'summit', '-f', 'game.json'])).value
  const drop = (await run(['despawn', 'entity', 'S'])).value
  await run(['apply', 'changes', ...session, ...pin(first.revision), '--stdin'], 0, drop)
  const saved = await content()
  assert.deepEqual((await run([...read, ...session, '--read-only'])).value, data)
  assert.equal(await content(), saved)
  const invalid = await invokeFragment(build, { '-': { ...data, schemaVersion: 0 } })
  assert.equal(invalid.ok, false)
  assert.deepEqual(invalid.error.path, ['schemaVersion'])
})
