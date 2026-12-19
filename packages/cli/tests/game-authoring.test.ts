import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  compileGameResult,
  component,
  defineFeature,
  derive,
  entity,
  event,
  game,
  gameResult,
  increment,
  matching,
  override,
  ref,
  system,
  when,
} from '../../../src/engine/composition/index.js'
import {
  fragmentSchema,
  registry as pluginRegistry,
  plugin,
  provides,
  reads,
  writes,
} from '../../../src/engine/plugins/index.js'
import { createRegistry, execute, type Environment, unwrap } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const left = entity('Barn', component('grain', 5))
const right = entity('Mill', component('grain', 2))
const work = system('Unload', matching('grain'), when(event('unload'), increment('grain', 1)))
const base = game(left, right, work)
const empty = ['create', 'game']
const create = [...empty, '--stdin']
const joinWith = ['compose', 'game', '-f', 'base.json', '--with', '-']
const json = (data: unknown) => JSON.stringify(data, null, 2)
const yaml = (data: unknown) =>
  '\uFEFF# 🚚 제분소\r\n' + stringify(data, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n')
const slice = (text: string, r: { start: { offset: number }; end: { offset: number } }) =>
  text.slice(r.start.offset, r.end.offset)
test('empty, single, grouped, linked and plugin-backed games share public fragment and game contracts', async (t) => {
  const { dir, call, flags } = await project(t)
  assert.deepEqual(call(empty).value, game())
  assert.deepEqual(call(create, 0, json(left)).value, game(left))
  const list = [game(left), right, work]
  assert.deepEqual(call(create, 0, yaml(list)).value, base)
  await writeFile(join(dir, 'base.json'), json([left, work]))
  assert.deepEqual(call(joinWith, 0, json(right)).value, base)
  assert.deepEqual(
    call(['create', 'game', '-f', 'game.yaml']).value,
    call(['compile', 'game', '-f', 'game.yaml']).value,
  )
  assert.deepEqual(
    cli(['get', 'schema', 'game-fragment']).value,
    z.toJSONSchema(fragmentSchema, { io: 'input' }),
  )
  assert.equal(call([...joinWith.slice(0, -1), 'inputs.json'], 1).error.code, 'composition.kind')
  assert.equal(call(create, 1, json([{ ok: true, value: left }])).error.code, 'schema.invalid')
  const pipe = processRun([...create, '--pass-through', ...flags], json(list))
  assert.equal(pipe.status, 0, pipe.stderr)
  assert.deepEqual(call(['compile', 'game', '--stdin'], 0, pipe.stdout).value, base)
  assert.equal(call(['create', 'game', '--plugins', 'missing.yaml'], 1).error.code, 'input.conflict')
  assert.equal(call([...joinWith, '--stdin'], 1, json(left)).error.code, 'input.conflict')
})

test('replace by ID through the verb or a fragment and reuse the result without changing original bytes', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, 'base.json')
  await writeFile(path, json(base))
  const better = entity('Barn', component('grain', 42))
  const day = system('Unload', matching('grain'), when(event('unload'), increment('grain', 3)))
  const args = ['override', 'game', ...joinWith.slice(2), '--read-only']
  const expected = unwrap(gameResult(base, override(better), override(day)))
  const modified = call(args, 0, yaml([better, day])).value
  assert.deepEqual(modified, expected)
  assert.deepEqual(call(joinWith, 0, json([override(better), override(day)])).value, expected)
  assert.deepEqual(
    call([...joinWith.slice(0, 2), '-f', '-', '--with', 'base.json'], 0, json([])).value,
    base,
  )
  assert.deepEqual(call(create, 0, json(modified)).value, expected)
  const raw = yaml([better, entity('Silo')])
  const missing = call(args, 1, raw)
  const problem = gameResult(base, override(better), override(entity('Silo')))
  assert.ok(!problem.ok)
  assert.deepEqual(missing.error, problem.error)
  assert.equal(missing.error.code, 'composition.missing')
  assert.deepEqual(missing.locations[0].source, [1, 'id'])
  assert.equal(slice(raw, missing.locations[0]), 'Silo')
  assert.equal(await readFile(path, 'utf8'), json(base))
})

test('link errors retain compiled paths and identify the actual file, nested member or replacement', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, 'base.json')
  await writeFile(path, json(base))
  const duplicate = json([entity('Spare'), game(entity('Shed'), right)])
  const clash = call(joinWith, 1, duplicate)
  const failure = compileGameResult(game(base, entity('Spare'), game(entity('Shed'), right)))
  assert.ok(!failure.ok)
  assert.deepEqual(clash.error, failure.error)
  const [point] = clash.locations
  assert.deepEqual(point.path, ['entities', 4, 'id'])
  assert.deepEqual(point.source, [1, 'entities', 1, 'id'])
  assert.equal(point.file, '-')
  assert.equal(slice(duplicate, point), '"Mill"')
  const broken = entity('Barn', derive('total', ref('absent')))
  const variant = yaml(override(broken))
  const bad = call(joinWith, 1, variant)
  assert.equal(bad.locations[0].file, '-')
  assert.deepEqual(bad.locations[0].source.slice(0, 3), ['item', 'components', 0])
  const first = json([game(entity('Port'), broken)])
  await writeFile(path, first)
  const invalid = call(joinWith, 1, json(right))
  assert.equal(invalid.locations[0].file, 'base.json')
  assert.deepEqual(invalid.locations[0].source.slice(0, 5), [0, 'entities', 1, 'components', 0])
  const ambiguous = json([left, left, override(left)])
  const collision = call(create, 1, ambiguous)
  assert.equal(collision.error.code, 'composition.ambiguous')
  assert.deepEqual(collision.locations[0].source, [2, 'item', 'id'])
  assert.equal(slice(ambiguous, collision.locations[0]), '"Barn"')
})

test('a selected expansion runs once and a generated override points to the original call on the right', async () => {
  const expansions: string[] = []
  const fields = z.strictObject({ id: z.string() })
  const add = defineFeature(fields, ({ id }) => {
    expansions.push(id)
    return [entity(id), entity(id + 'Annex')]
  })
  const replace = defineFeature(fields, ({ id }) => {
    expansions.push(id)
    return override(entity(id, derive('total', ref('absent'))))
  })
  const plugins = pluginRegistry(
    plugin(
      'farm.store',
      1,
      provides('add', add),
      provides('replace', replace, reads('absent'), writes('total')),
    ),
  )
  const rightSide = yaml({
    version: 1,
    compose: [
      { use: 'add', options: { id: 'Store' } },
      { use: 'replace', options: { id: 'Barn' } },
    ],
  })
  const data: Record<string, string> = {
    'base.json': json(base),
    'right.yaml': rightSide,
    'pins.yaml': 'kind: plugins\nversion: 1\nrequires: [{id: farm.store, version: 1}]',
  }
  const calls: string[] = []
  const env: Environment = {
    project: '.',
    plugins,
    permissions: ['read', 'filesystem'],
    async read(file) {
      calls.push(file)
      return data[file]
    },
  }
  const registry = createRegistry()
  const args = ['compose', 'game', '-f', 'base.json', '--with', 'right.yaml', '--plugins', 'pins.yaml']
  const response = await execute(parseArgv(args, registry, 'farm').command, env, registry)
  assert.ok(!response.ok)
  assert.equal(response.error.code, 'composition.invalid')
  assert.deepEqual(calls.sort(), Object.keys(data).sort())
  assert.deepEqual(expansions, ['Store', 'Barn'])
  const location = response.locations![0]
  assert.equal(location.file, 'right.yaml')
  assert.equal(location.match, 'generated')
  assert.deepEqual(location.source, ['compose', 1, 'options'])
  assert.deepEqual(location.origin, location.source)
  assert.match(slice(rightSide, location), /Barn/)
  calls.length = 0
  expansions.length = 0
  data['right.yaml'] = rightSide.replace('Barn', 'Silo')
  const bad = await execute(parseArgv(args, registry, 'missing').command, env, registry)
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'composition.missing')
  assert.deepEqual(bad.error.path, ['parts', 3, 'item', 'id'])
  assert.deepEqual(calls.sort(), Object.keys(data).sort())
  assert.deepEqual(expansions, ['Store', 'Silo'])
  assert.equal(bad.locations![0].file, 'right.yaml')
  assert.equal(bad.locations![0].match, 'generated')
  assert.deepEqual(bad.locations![0].source, ['compose', 1, 'options'])
  assert.match(slice(data['right.yaml'], bad.locations![0]), /Silo/)
})
