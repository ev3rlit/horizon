import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { gamePlugins } from '../../../works/plugins.js'
import { defineFeature, entity, expandGame, game } from '../../../src/engine/composition/index.js'
import { plugin, provides, registry as pluginRegistry } from '../../../src/engine/plugins/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const examples = 'packages/cli/examples/'
const file = examples + 'archery.scenario.yaml'
const plugins = examples + 'archery.plugins.yaml'
const selection = readFileSync(root + plugins, 'utf8')
const selected = ['--plugins', plugins]
const { features } = gamePlugins.link(parse(selection))
const story = parse(readFileSync(root + file, 'utf8'))
const [actor, east, west, arrow, spark] = story.compose
const asset = { version: 1, compose: story.compose }
const create = ['create', 'call']
const compile = ['compile', 'calls', '--stdin']
const json = JSON.stringify
test('create reusable entity and system calls, expand a lone system before binding and preserve omitted defaults', () => {
  for (const call of [actor, east, arrow]) {
    const made = cli([...create, call.use, ...selected, '--stdin'], 0, stringify(call.options)).value
    assert.deepEqual(made, call)
    const out = cli([...compile, ...selected, '--emit', 'fragments'], 0, json(made)).value
    assert.deepEqual(out, features.expand({ version: 1, compose: [call] }))
    assert.ok('kind' in out[0])
    assert.equal(out[0].kind, call === arrow ? 'system' : 'entity')
  }
  const unlinked = processRun([...compile, ...selected, '--pass-through'], json(arrow))
  assert.equal(unlinked.status, 0, unlinked.stderr)
  assert.deepEqual(JSON.parse(unlinked.stdout), { version: 1, compose: [arrow] })
  const alone = cli(['create', 'game', '--stdin', ...selected], 1, unlinked.stdout)
  assert.equal(alone.error.code, 'composition.invalid')
  const missing = cli([...create, 'strike', '--stdin'], 1, json(arrow.options))
  assert.equal(missing.error.code, 'capability.missing')
  assert.deepEqual(missing.error.path, ['resource', 'id'])
  assert.equal(processRun(['complete', '--', ...create, ...selected, 'str']).stdout, 'strike\n')
  assert.equal(
    processRun(['complete', '--', ...create, '--stdin', ...selected, 'str']).stdout,
    'strike\n',
  )
  assert.equal(processRun(['complete', '--', ...create, '--plugins', '-', 'str']).stdout.trim(), '')
  assert.equal(processRun(['complete', '--', ...create, 'str']).stdout.trim(), '')
})

test('composition is associative and the same calls build a game, scenario or reusable fragments', async (t) => {
  const { call, dir } = await project(t)
  const data: Record<string, unknown> = {
    a: actor,
    b: [east, west],
    c: [arrow, spark],
    ab: [actor, east, west],
    bc: [east, west, arrow, spark],
    timer: story.clock,
  }
  for (const [id, value] of Object.entries(data)) await writeFile(join(dir, id + '.json'), json(value))
  await writeFile(join(dir, 'range.yaml'), selection)
  const library = ['--plugins', 'range.yaml']
  const joinCalls = (left: string, right: string) =>
    call(['compose', 'calls', '-f', left + '.json', '--with', right + '.json', ...library]).value
  assert.deepEqual(joinCalls('a', 'b'), data.ab)
  assert.deepEqual(joinCalls('b', 'c'), data.bc)
  assert.deepEqual(joinCalls('a', 'bc'), joinCalls('ab', 'c'))
  const input = json(joinCalls('ab', 'c'))
  const usable = call([...compile, ...library], 0, input).value
  assert.deepEqual(usable, asset)
  const fragments = call([...compile, ...library, '--emit', 'fragments'], 0, input).value
  assert.deepEqual(fragments, features.expand(asset))
  assert.deepEqual(call(['create', 'game', '--stdin'], 0, json(fragments)).value, game(fragments))
  assert.deepEqual(
    call(['create', 'game', '--stdin', ...library], 0, json(usable)).value,
    expandGame(features, asset),
  )
  assert.deepEqual(
    call(['create', 'scenario', '--clock', 'timer.json', '--stdin', ...library], 0, input).value.compose,
    story.compose,
  )
  assert.deepEqual(cli(['export', 'calls', '-f', file]).value, story.compose)
  assert.deepEqual(cli(['export', 'call', '3', '--stdin'], 0, json(usable)).value, arrow)
  assert.equal(cli(['export', 'call', '5', '-f', file], 1).error.code, 'call.missing')
  assert.equal(
    processRun(['complete', '--', 'export', 'call', '-f', file, '']).stdout,
    '0\n1\n2\n3\n4\n',
  )
  const schema = z.fromJSONSchema(cli(['get', 'schema', 'composition', ...selected]).value)
  assert.ok(schema.safeParse(usable).success)
  assert.equal(schema.safeParse({ ...usable, compose: [{ use: 'strike', options: {} }] }).success, false)
})

test('bad options point into the original operand even after concatenation and nested feature failures', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'actor.json'), json(actor))
  await writeFile(join(dir, 'range.yaml'), selection)
  const bad = { ...arrow, options: { ...arrow.options, cooldown: '1ns' } }
  const library = ['--plugins', 'range.yaml']
  const first = ['compose', 'calls', '--stdin', '--with', 'actor.json']
  const last = ['compose', 'calls', '-f', 'actor.json', '--with', '-']
  for (const [args, value, path, index] of [
    [[...create, 'strike', '--stdin'], bad.options, ['cooldown'], 0],
    [compile, bad, ['options', 'cooldown'], 0],
    [first, [east, bad], [1, 'options', 'cooldown'], 1],
    [last, [east, bad], [1, 'options', 'cooldown'], 2],
  ] as const) {
    const wire = json(value)
    const issue = call([...args, ...library], 1, wire)
    assert.equal(issue.error.code, 'feature.expand')
    assert.deepEqual(issue.error.path, ['compose', index, 'options'])
    assert.equal(issue.error.cause.code, 'ability.duration')
    const loc = issue.locations.find((d: { code: string }) => d.code === 'ability.duration')
    assert.deepEqual(loc.source, path)
    assert.equal(loc.file, '-')
    assert.equal(wire.slice(loc.start.offset, loc.end.offset), '"1ns"')
  }
  const invalid = call(
    [...last, ...library],
    1,
    json({ ...arrow, options: { ...arrow.options, cost: 0 } }),
  )
  assert.equal(invalid.error.code, 'schema.invalid')
  assert.deepEqual(invalid.locations[0].source, ['options', 'cost'])
  assert.equal(
    call(['compose', 'calls', '--stdin', '--with', '-'], 1, json(actor)).error.code,
    'input.conflict',
  )
  assert.equal(call([...compile, ...library], 1, '[]').error.code, 'schema.invalid')
})

test('host features expand once per call, source reads are shared, and extracting calls does not require a registry', async () => {
  const trace: string[] = [],
    reads: string[] = []
  const station = defineFeature(z.strictObject({ id: z.string() }), ({ id }) => {
    trace.push(id)
    return entity(id)
  })
  const plugins = pluginRegistry(plugin('weather.station', 3, provides('station', station)))
  const source = { use: 'station', options: { id: 'Summit' } }
  const files: Record<string, unknown> = {
    'site.json': source,
    'names.json': { kind: 'plugins', version: 1, requires: [{ id: 'weather.station', version: 3 }] },
    'site.compose.json': { version: 1, compose: [source] },
  }
  const env = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    plugins,
    async read(file: string) {
      reads.push(file)
      return json(files[file])
    },
  }
  const registry = createRegistry()
  const run = (args: string[]) => execute(parseArgv(args, registry, 'station').command, env, registry)
  const extracted = await run(['export', 'calls', '-f', 'site.compose.json'])
  assert.ok(extracted.ok)
  assert.deepEqual(extracted.value, [source])
  assert.deepEqual(trace, [])
  reads.length = 0
  const merged = await run([
    'compose',
    'calls',
    '-f',
    'site.json',
    '--with',
    'site.json',
    '--plugins',
    'names.json',
  ])
  assert.ok(merged.ok, JSON.stringify(merged))
  assert.deepEqual(merged.value, [source, source])
  assert.deepEqual(trace, ['Summit', 'Summit'])
  assert.deepEqual(reads.sort(), ['names.json', 'site.json'])

  files['full.json'] = Array(1024).fill(source)
  const overflow = await run([
    'compose',
    'calls',
    '-f',
    'full.json',
    '--with',
    'site.json',
    '--plugins',
    'names.json',
  ])
  assert.ok(!overflow.ok)
  assert.equal(overflow.error.code, 'schema.invalid')
  assert.deepEqual(trace, ['Summit', 'Summit'])
})

test('export preserves a catalog query for the scenario compiler and never silently resolves it as settings', () => {
  const expedition = 'works/expedition.scenario.yaml'
  const data = parse(readFileSync(root + expedition, 'utf8'))
  const query = processRun(['export', 'call', '0', '-f', expedition, '--pass-through'])
  assert.equal(query.status, 0, query.stderr)
  assert.deepEqual(JSON.parse(query.stdout), data.compose[0])
  assert.ok('from' in data.compose[0])
  assert.equal(cli(compile, 1, query.stdout).error.code, 'schema.invalid')
})
