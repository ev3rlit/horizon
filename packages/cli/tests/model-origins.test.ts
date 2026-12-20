import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  above,
  component,
  derive,
  defineFeature,
  compileGameResult,
  entity,
  game,
  gameResult,
  override,
  query,
  ref,
  relationType,
  values,
  type GamePart,
} from '../../../src/engine/composition/index.js'
import { z } from 'zod'
import {
  registry as pluginRegistry,
  plugin,
  provides,
  reads,
  writes,
} from '../../../src/engine/plugins/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { opening } from './model-session.js'

const health = component('Health', {
  type: 'struct',
  fields: { current: { type: 'number', min: 0, default: 80 } },
})
const broken = component('Health', {
  type: 'struct',
  fields: { current: { type: 'number', min: 5, default: 0 } },
})
const mage = entity('Mage', health)
const rowan = entity('Rowan', mage)
const stone = entity('Stone')
const living = query('Living', ['Health'])
const owns = relationType('Owns', [], [])
const command = ['compose', 'game', '-f', 'left.json', '--with', '-']

function failure(...parts: GamePart[]) {
  const assembled = gameResult(parts)
  if (!assembled.ok) return assembled.error
  const plan = compileGameResult(assembled.value)
  assert.equal(plan.ok, false)
  return plan.error
}

test('query and relation diagnostics locate the contributing declaration across lists and games', async (t) => {
  const { run, dir } = await opening(t)
  const left = game(rowan, living, owns)
  await writeFile(join(dir, 'left.json'), JSON.stringify(left))
  const bad = query('Broken', ['Health'], { where: above(ref('Health', ['absent']), 0) })
  for (const [right, source] of [
    [bad, ['where', 'left', 'path', 0]],
    [
      [stone, game(bad)],
      [1, 'queries', 0, 'where', 'left', 'path', 0],
    ],
    [
      [game(query('Other', ['Health'])), query('Missing', ['Health'], { include: ['Absent'] })],
      [1, 'include', 0],
    ],
    [relationType('Holds', [], [], { inverse: 'Holds' }), ['inverse']],
    [
      [stone, game(owns)],
      [1, 'relationTypes', 0, 'id'],
    ],
  ] satisfies [GamePart | GamePart[], (string | number)[]][]) {
    const result = await run(command, 1, right)
    assert.deepEqual(result.error, failure(left, ...[right].flat()))
    const point = result.locations?.[0]
    assert.equal(point?.file, '-')
    assert.deepEqual(point.path, result.error.path)
    assert.deepEqual(point.source, source)
    assert.equal(point.match, 'exact')
  }
})

test('interned type definitions and conflicts report the declaring schema, even on replacement', async (t) => {
  const { run, dir } = await opening(t)
  const left = game(stone)
  await writeFile(join(dir, 'left.json'), JSON.stringify(left))
  const bad = entity('Stone', broken)
  const replaced = [entity('Barn'), override(bad)]
  const invalid = await run(command, 1, replaced)
  assert.deepEqual(invalid.error, failure(left, ...replaced))
  assert.deepEqual(invalid.locations?.[0].source, [
    1,
    'item',
    'components',
    0,
    'schema',
    'fields',
    'current',
    'default',
  ])
  assert.equal(invalid.locations[0].file, '-')
  const duplicate = await run(command, 1, [rowan, entity('Other', broken)])
  assert.deepEqual(duplicate.error, failure(left, rowan, entity('Other', broken)))
  assert.deepEqual(duplicate.locations?.[0].source, [1, 'components', 0, 'schema'])
  assert.equal(duplicate.locations[0].file, '-')
  const direct = game(entity('Villager', broken))
  await writeFile(join(dir, 'left.json'), JSON.stringify([stone, direct]))
  const project = await run(command, 1, entity('Other'))
  assert.deepEqual(project.error, failure(stone, direct, entity('Other')))
  assert.deepEqual(project.locations?.[0].source, [1, 'types', 'Health', 'fields', 'current', 'default'])
  assert.equal(project.locations[0].file, 'left.json')
})

test('a later component keeps its declaration index when an inherited dependency leaves the placement', async (t) => {
  const { run, dir } = await opening(t)
  const left = game(stone)
  await writeFile(join(dir, 'left.json'), JSON.stringify(left))
  const bad = entity('Mira', mage, derive('Power', ref('Absent')))
  const result = await run(command, 1, bad)
  assert.deepEqual(result.error, failure(left, bad))
  assert.deepEqual(result.error.path, ['entities', 1, 'components', 0, 'value', 'component'])
  assert.deepEqual(result.locations[0].source, ['components', 1, 'value', 'component'])
  assert.equal(result.locations[0].match, 'exact')
})

test('generated declarations reuse one feature expansion and blame its options', async () => {
  const calls: string[] = []
  const feature = defineFeature(z.strictObject({ id: z.string() }), ({ id }) => {
    calls.push(id)
    return id === 'Broken'
      ? [stone, entity('Mira', broken)]
      : [stone, query('Missing', ['Health'], { include: ['Absent'] })]
  })
  const plugins = pluginRegistry(
    plugin('magic.book', 1, provides('add', feature, reads('Health', 'Absent'), writes('Health'))),
  )
  const registry = createRegistry()
  const cmd = parseArgv(
    ['create', 'game', '-f', 'game.json', '--plugins', 'pins.json'],
    registry,
    'test',
  ).command
  for (const [id, code] of [
    ['Broken', 'field.range'],
    ['Missing', 'query.reference'],
  ]) {
    const docs: Record<string, unknown> = {
      'game.json': { version: 1, compose: [{ use: 'add', options: { id } }] },
      'pins.json': { kind: 'plugins', version: 1, requires: [{ id: 'magic.book', version: 1 }] },
    }
    const r = await execute(
      cmd,
      {
        project: '.',
        plugins,
        permissions: ['read', 'filesystem'],
        async read(file) {
          return JSON.stringify(docs[file])
        },
      },
      registry,
    )
    assert.equal(r.ok, false)
    assert.equal(r.error.code, code)
    assert.equal(r.locations?.[0].file, 'game.json')
    assert.equal(r.locations?.[0].match, 'generated')
    assert.deepEqual(r.locations?.[0].source, ['compose', 0, 'options'])
  }
  assert.deepEqual(calls, ['Broken', 'Missing'])
})

test('conflicting inherited values point to both templates after dependency collection', async (t) => {
  const { run, dir } = await opening(t)
  const left = game(stone)
  await writeFile(join(dir, 'left.json'), JSON.stringify(left))
  const first = entity('First', mage, values(health, { current: 50 }))
  const second = entity('Second', mage, values(health, { current: 100 }))
  const right = entity('Mira', first, second)
  const conflict = await run(command, 1, [rowan, right])
  assert.deepEqual(conflict.error, failure(left, rowan, right))
  assert.deepEqual(
    conflict.locations?.map((point: { file: string; source: unknown }) => [point.file, point.source]),
    [
      ['-', [1, 'templates', 'Second', 'values', 'Health', 'current']],
      ['-', [1, 'templates', 'First', 'values', 'Health', 'current']],
    ],
  )
})
