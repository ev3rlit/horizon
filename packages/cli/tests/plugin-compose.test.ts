import assert from 'node:assert/strict'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import { gamePlugins } from '../../../works/plugins.js'
import { registry as pluginRegistry, plugin, provides } from '../../../src/engine/plugins/index.js'
import { defineFeature, game, entity, expandGame } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, operation, type Environment, type Permission } from '../src/index.js'
import { parseArgv, help } from '../src/cli.js'
import { preflight } from '../src/service.js'
import { cli, processRun, root } from './process.js'
import { project, pin } from './sessions.js'

const forest = 'works/grove.plugins.yaml',
  orchard = 'works/orchard.plugins.yaml'
const grove = 'works/grove.compose.yaml',
  story = 'works/orchard.scenario.yaml'
const source = (file: string) => readFile(root + file, 'utf8')
const selected = ['--plugins', orchard]

test('capability names, search, composition and creation use the selected library and do not leak built-ins', async () => {
  const features = gamePlugins.link(parse(await source(orchard))).features
  const found = cli(['find', 'capabilities', '--query', 'trees', ...selected]).value
  assert.deepEqual(
    found,
    features.search('trees').map(({ use, input }) => ({ id: use, options: input })),
  )
  assert.equal(found[0].id, 'grove')
  assert.deepEqual(cli(['get', 'capabilities', ...selected]).value, ['grove', 'harvest'])
  assert.deepEqual(cli(['describe', 'capability', 'grove', ...selected]).value, found[0])
  assert.deepEqual(cli(['get', 'schema', 'composition', ...selected]).value, features.catalog())
  assert.equal(cli(['get', 'schema', 'command', ...selected], 1).error.code, 'input.conflict')
  assert.equal(
    cli(['describe', 'capability', 'traveller', ...selected], 1).error.code,
    'capability.missing',
  )
  assert.ok(cli(['get', 'capabilities']).value.includes('traveller'))
  const opts = { trees: 2, capacity: 15 }
  const pear = cli(
    ['create', 'entity', 'Pear', '--with', 'grove', ...selected, '--stdin'],
    0,
    JSON.stringify(opts),
  ).value
  assert.deepEqual(pear, features.expand(parse(await source(grove)))[0])
  const failed = cli(
    ['create', 'entity', 'Pear', '--with', 'grove', ...selected, '--stdin'],
    1,
    'trees: 20\ncapacity: 15\n',
  )
  assert.equal(failed.error.cause.code, 'grove.capacity')
  assert.deepEqual(failed.locations.at(-1).source, ['trees'])
  assert.equal(cli(['create', 'entity', 'Pear', ...selected], 1).error.code, 'input.conflict')
  const complete = (...words: string[]) => processRun(['complete', '--', ...words]).stdout.trim()
  assert.equal(complete('describe', 'capability', ...selected, 'har'), 'harvest')
  assert.equal(complete('create', 'entity', 'Pear', ...selected, '--with', 'gr'), 'grove')
  assert.equal(complete('describe', 'capability', '--plugins', forest, 'har'), '')
})

test('discovery declares optional file access once, preflights it, and denies it before host access', async () => {
  const registry = createRegistry()
  let reads = 0
  const env: Environment = {
    project: '.',
    permissions: ['read'],
    async read(path) {
      reads++
      return source(path)
    },
  }
  for (const args of [
    ['get', 'capabilities'],
    ['describe', 'capability', 'traveller'],
    ['find', 'capabilities', '--query', 'heat'],
    ['get', 'schema', 'composition'],
  ]) {
    const make = (extra: string[]) => parseArgv([...args, ...extra], registry, 'discovery').command
    const info = help(registry, args.slice(0, 2)).commands[0]
    assert.deepEqual(info.permissions, ['read'])
    assert.deepEqual(info.argumentPermissions, { plugins: ['filesystem'] })
    assert.ok((await execute(make([]), env, registry)).ok)
    const result = await execute(make(selected), env, registry)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'permission.denied')
    assert.deepEqual(result.error.context, { permission: 'filesystem' })
    const permitted = { ...env, permissions: ['read', 'filesystem'] as const }
    assert.deepEqual((await preflight(make(selected), permitted, registry)).permissions, [
      'read',
      'filesystem',
    ])
    assert.deepEqual((await preflight(make([]), permitted, registry)).permissions, ['read'])
  }
  assert.equal(reads, 0)
  assert.match(processRun(['help', 'get', 'capabilities']).stdout, /--plugins.*filesystem/)
  const cmd = parseArgv(
    ['complete', '--', 'describe', 'capability', ...selected, ''],
    registry,
    'suggest',
  ).command
  const result = await execute(cmd, env, registry)
  assert.ok(result.ok)
  assert.deepEqual(result.value, [])
  assert.equal(reads, 0)
})

test('argument permissions are registered immutably, additive, and cannot refer to defaults or missing arguments', async () => {
  const registry = createRegistry()
  const make = (argumentPermissions: Record<string, Permission[]>) => ({
    kind: 'forecast',
    summary: 'Forecast records',
    operations: [
      operation({
        verb: 'get',
        summary: 'List forecasts',
        effect: 'read',
        permissions: ['read'],
        argumentPermissions,
        args: z.strictObject({ file: z.string().optional(), hours: z.int().default(24) }),
        result: z.boolean(),
        run: () => true,
      }),
    ],
  })
  assert.throws(() => registry.register(make({ missing: ['filesystem'] })))
  assert.throws(() => registry.register(make({ hours: ['filesystem'] })))
  const fields: Record<string, Permission[]> = { file: ['read', 'filesystem'] }
  registry.register(make(fields))
  fields.file.length = 0
  const cmd = parseArgv(['get', 'forecast', '-f', 'day.yaml'], registry, 'pinned').command
  const env: Environment = { project: '.', permissions: ['read'], read: async () => '' }
  const blocked = await execute(cmd, env, registry)
  assert.ok(!blocked.ok)
  assert.equal(blocked.error.code, 'permission.denied')
  const checked = await preflight(cmd, { ...env, permissions: ['read', 'filesystem'] }, registry)
  assert.deepEqual(checked.permissions, ['read', 'filesystem'])
})

test('a custom selection is read once and each requested feature runs once after discovery', async () => {
  const registry = createRegistry()
  const calls: string[] = [],
    reads: string[] = []
  const station = defineFeature(z.strictObject({ id: z.string() }), ({ id }) => {
    calls.push(id)
    return entity(id)
  })
  const plugins = pluginRegistry(plugin('weather.station', 3, provides('station', station)))
  const env: Environment = {
    project: '.',
    permissions: ['read', 'filesystem'],
    plugins,
    read: async (path) => {
      reads.push(path)
      if (path === 'devices.yaml')
        return 'kind: plugins\nversion: 1\nrequires: [{id: weather.station, version: 3}]'
      return JSON.stringify({
        version: 1,
        compose: [{ use: 'station', options: { id: path.split('.')[0] } }],
      })
    },
  }
  const run = (...args: string[]) =>
    execute(parseArgv([...args, '--plugins', 'devices.yaml'], registry, 'custom').command, env, registry)
  const list = await run('get', 'capabilities')
  assert.ok(list.ok, JSON.stringify(list))
  assert.deepEqual(list.value, ['station'])
  assert.deepEqual(calls, [])
  reads.length = 0
  const merged = await run('compose', 'game', '-f', 'Harbor.json', '--with', 'Summit.json')
  assert.ok(merged.ok, JSON.stringify(merged))
  assert.deepEqual(merged.value, game(entity('Harbor'), entity('Summit')))
  assert.deepEqual(calls, ['Harbor', 'Summit'])
  assert.deepEqual(reads.sort(), ['Harbor.json', 'Summit.json', 'devices.yaml'])
})

test('two fragments and their declared fields can be reused in a world or network', async () => {
  const features = gamePlugins.link(parse(await source(orchard))).features
  const extra = { version: 1, compose: [{ use: 'harvest', options: {} }] }
  const expected = game(features.expand(parse(await source(grove))), features.expand(extra))
  const merged = cli(
    ['compose', 'game', '-f', grove, '--with', '-', ...selected],
    0,
    JSON.stringify(extra),
  ).value
  assert.deepEqual(merged, expected)
  const raw = cli(
    ['compose', 'game', '-f', grove, '--with', '-', ...selected],
    0,
    JSON.stringify(entity('Watch')),
  ).value
  assert.deepEqual(raw, game(features.expand(parse(await source(grove))), entity('Watch')))
  const base = 'packages/cli/examples/starter.world.json'
  const world = cli(['compose', 'world', '-f', base, '--with', story, ...selected]).value
  assert.deepEqual(world.simulation.game, expected)
  const fields = [
    {
      kind: 'replicate',
      signal: { kind: 'ref', entity: 'Pear', component: 'fruit' },
      authority: { kind: 'server' },
      policies: [{ kind: 'rate', hz: 10 }],
    },
  ]
  const network = cli(
    ['compose', 'network', '-f', grove, '--with', '-', ...selected],
    0,
    JSON.stringify(fields),
  ).value
  assert.deepEqual(network.game, expandGame(features, parse(await source(grove))))
  assert.deepEqual(network.fields, fields)
  const invalid = cli(
    ['compose', 'game', '-f', grove, '--with', '-', '--plugins', forest],
    1,
    JSON.stringify(extra),
  )
  assert.equal(invalid.locations[0].file, '-')
  assert.equal(
    cli(['compose', 'world', '-f', base, '--with', '-', ...selected], 1, JSON.stringify(merged)).error
      .code,
    'input.conflict',
  )
})

test('project additions lower selected fragments to portable declarations before any publication', async (t) => {
  const { dir, call } = await project(t)
  const pins = 'selection.yaml',
    sourceFile = 'grove.yaml',
    file = 'garden.project.json'
  await copyFile(root + forest, join(dir, pins))
  await copyFile(root + grove, join(dir, sourceFile))
  const args = ['--with', sourceFile, '--plugins', pins]
  const first = call(['create', 'project', 'garden', ...args]).value
  const saved = call(['inspect', 'project', '-f', file]).value.project
  assert.deepEqual(saved.parts[0], cli(['compile', 'game', '-f', grove, '--plugins', forest]).value)
  const before = await readFile(join(dir, file), 'utf8')
  const command = [
    'compose',
    'project',
    '-f',
    file,
    '--with',
    '-',
    '--plugins',
    pins,
    ...pin(first.nextRevision),
  ]
  const other = (await source(grove)).replace('Pear', 'Apple')
  const preview = call([...command, '--dry-run'], 0, other).value
  assert.deepEqual(preview.entities, ['Pear', 'Apple'])
  assert.equal(await readFile(join(dir, file), 'utf8'), before)
  const bad = call(command, 1, other.replace('trees: 2', 'trees: 20'))
  assert.equal(bad.error.cause.code, 'grove.capacity')
  assert.equal(bad.locations[0].file, '-')
  assert.equal(await readFile(join(dir, file), 'utf8'), before)
  assert.equal(call(command, 0, other).value.applied, true)
  await writeFile(join(dir, pins), 'missing')
  await writeFile(join(dir, sourceFile), 'missing')
  const result = call(['compile', 'project', '-f', file]).value
  const state = call(['simulate', 'world', '--stdin', '--at', '3s'], 0, JSON.stringify(result)).value
    .simulation.values
  assert.deepEqual([state['Pear.fruit'], state['Apple.fruit']], [8, 8])
  assert.equal(call(['create', 'project', 'other', '--plugins', pins], 1).error.code, 'input.required')
})
