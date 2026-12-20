import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  compileSchemas,
  removeSchema,
  replaceSchema,
  schemaAlias,
  schemaSet,
  standardSchemas,
  useSchema,
} from '../../../src/engine/schemas/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { processRun } from './process.js'
import { project } from './sessions.js'

const arrangement = schemaAlias('arrangement', useSchema('music'))
const base = schemaSet('Deck', standardSchemas.ir)
const reduced = schemaSet('Deck', standardSchemas.ir, removeSchema('emission'))
const full = schemaSet('Deck', ...reduced.parts, arrangement)
const file = 'deck.schemaSet.yaml'
const compose = ['compose', 'schema-set', '-f', file, '--read-only']
test('create the core Deck catalog from the standard set, a removal and a reusable alias', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, file)
  const initial = call(['create', 'schema-set', 'Deck', '--base', 'standard']).value
  assert.deepEqual(initial, base)
  await writeFile(path, stringify(initial))
  const removed = call([...compose, '--remove', 'emission']).value
  assert.deepEqual(removed, reduced)
  const alias = processRun([
    'create',
    'document-type',
    'arrangement',
    '--key',
    'music',
    '--pass-through',
  ])
  assert.equal(alias.status, 0, alias.stderr)
  assert.deepEqual(JSON.parse(alias.stdout), arrangement)
  const before = stringify(removed)
  await writeFile(path, before)
  const joined = call([...compose, '--with', '-'], 0, alias.stdout).value
  assert.deepEqual(joined, full)
  assert.equal(await readFile(path, 'utf8'), before)
  const creation = call(
    ['create', 'schema-set', 'Deck', '--base', 'standard', '--with', '-'],
    0,
    stringify([removeSchema('emission'), arrangement]),
  ).value
  assert.deepEqual(creation, full)
  assert.deepEqual(call(['create', 'schema-set', 'Empty']).value, schemaSet('Empty'))
  assert.deepEqual(
    call(['get', 'document-types', '--stdin'], 0, JSON.stringify(creation)).value,
    compileSchemas(full).entries,
  )
  assert.equal(
    processRun(['complete', '--', 'create', 'document-type', 'arrangement', '--key', 'musi']).stdout,
    'music\n',
  )
})
test('a replacement resolves the active nested reference and can be re-exported without its previous address', async (t) => {
  const { call, dir } = await project(t)
  const original = schemaSet('Ship', schemaSet('Base', useSchema('game'), arrangement))
  await writeFile(join(dir, file), stringify(original))
  const alias = call([
    'create',
    'document-type',
    'arrangement',
    '--key',
    'soundtrack',
    '--tags',
    '["ship.score"]',
  ]).value
  assert.deepEqual(alias, schemaAlias('arrangement', useSchema('soundtrack', 'ship.score')))
  const updated = call([...compose, '--replace', '-'], 0, stringify(alias)).value
  assert.deepEqual(updated, schemaSet('Ship', ...original.parts, replaceSchema(alias)))
  const read = ['export', 'document-type', 'arrangement', '--emit', 'reference', '--stdin']
  assert.deepEqual(call(read, 0, JSON.stringify(updated)).value, alias)
  assert.deepEqual(call(read, 0, JSON.stringify(original)).value, arrangement)
  assert.deepEqual(call(['create', 'document-type', 'game']).value, useSchema('game'))
  const patch = schemaSet('Replace', replaceSchema(alias), removeSchema('game'))
  assert.deepEqual(
    call([...compose, '--with', '-'], 0, stringify(patch)).value,
    schemaSet('Ship', ...original.parts, patch),
  )
  const broken = schemaSet('Ship', useSchema('Missing'))
  assert.deepEqual(
    call(['compose', 'schema-set', '--stdin', '--remove', 'Missing'], 0, stringify(broken)).value,
    schemaSet('Ship', ...broken.parts, removeSchema('Missing')),
  )
})
test('unknown, duplicate, missing and conflicting edits do not import code and identify the supplied operand', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, file)
  const initial = stringify(schemaSet('Ship', useSchema('game'), useSchema('domain', 'domain')))
  await writeFile(path, initial)
  const rejected = call(['create', 'document-type', 'extra', '--key', 'missing'], 1)
  assert.equal(rejected.error.code, 'schemas.binding')
  assert.equal(call(['create', 'document-type', 'extra', '--key', './external.js'], 1).ok, false)
  const conflict = schemaAlias('game', useSchema('music', 'domain'))
  const bad = call([...compose, '--replace', '-'], 1, stringify(conflict))
  assert.equal(bad.error.code, 'schemas.tag')
  assert.deepEqual(bad.locations[0].source, ['parts', 1, 'tags', 0])
  assert.equal(bad.locations[0].file, file)
  const wrong = call(
    [...compose, '--replace', '-'],
    1,
    stringify(schemaAlias('domain', useSchema('missing'))),
  )
  assert.equal(wrong.error.code, 'schemas.binding')
  assert.deepEqual(wrong.locations[0].source, ['key'])
  const duplicate = call([...compose, '--with', '-'], 1, stringify([arrangement, useSchema('domain')]))
  assert.deepEqual(duplicate.locations[0].source, [1, 'id'])
  assert.equal(duplicate.error.code, 'schemas.duplicate')
  const missing = call([...compose, '--remove', 'ghost'], 1)
  assert.equal(missing.error.code, 'schemas.unknown')
  assert.equal(missing.locations, undefined)
  assert.equal(await readFile(path, 'utf8'), initial)
  const registry = createRegistry()
  let reads = 0
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    async read() {
      reads++
      return initial
    },
  }
  const request = parseArgv([...compose, '--remove', 'game'], registry, 'compose').command
  for (const args of [
    { file },
    { file, with: 'x.json', replace: 'y.json' },
    { file, remove: 'game', with: 'x.json' },
  ]) {
    const result = await execute({ ...request, arguments: args }, host, registry)
    assert.ok(!result.ok)
    assert.ok(['input.conflict', 'input.required'].includes(result.error.code))
  }
  assert.equal(reads, 0)
})
