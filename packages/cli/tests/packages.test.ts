import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { registry as pluginRegistry, needs, plugin, plugins } from '../../../src/engine/plugins/index.js'
import { forest, picking, gamePlugins } from '../../../works/plugins.js'
import { createRegistry, execute, type Environment } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const orchard = 'works/orchard.plugins.yaml'
const grove = 'works/grove.plugins.yaml'
function inspect(...args: string[]) {
  const out = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(out.status, 0, out.stderr || out.stdout.slice(0, 300))
  return JSON.parse(out.stdout)
}
function pass(args: string[], input?: string) {
  const out = processRun([...args, '--pass-through', '--json'], input)
  assert.equal(out.status, 0, out.stderr || out.stdout.slice(0, 300))
  assert.equal(out.stderr, '')
  return out.stdout
}

test('package catalog, declared access, selection and schemas match the engine and inspector', () => {
  const actual = cli(['get', 'packages']).value
  assert.deepEqual(actual, gamePlugins.catalog())
  assert.deepEqual(actual, inspect('--packages'))
  const matches = cli(['find', 'plugins', '--query', 'grove.empty']).value
  assert.deepEqual(matches, inspect('--packages', '--search=grove.empty'))
  assert.deepEqual(
    matches.map((m: { id: string }) => m.id),
    ['gameplay.harvest'],
  )
  assert.deepEqual(cli(['describe', 'package', 'gameplay.harvest']).value, matches)
  assert.deepEqual(matches[0].provides[0].writes, ['fruit'])
  assert.deepEqual(matches[0].provides[0].emits, ['picked'])
  assert.equal(cli(['describe', 'package', 'unavailable'], 1).error.code, 'package.missing')
  assert.deepEqual(cli(['get', 'schema', 'plugins']).value, inspect('--schema=plugins'))
  assert.deepEqual(cli(['get', 'schema', 'plugin-lock']).value, inspect('--schema=pluginLock'))
  const report = cli(['explain', 'plugins', '-f', orchard]).value
  assert.deepEqual(report.lock, inspect('--plugins=' + orchard, '--lock'))
  assert.deepEqual(report.catalog, inspect('--plugins=' + orchard, '--catalog'))
  assert.deepEqual(
    report.packages.map(({ id, version }: { id: string; version: number }) => ({ id, version })),
    report.lock.packages,
  )
  assert.equal(
    processRun(['complete', '--', 'describe', 'package', 'sim']).stdout.trim(),
    'simulation.forest',
  )
})

test('pinned requests compose, recompose and lower to a deterministic lock with transitive dependencies once', () => {
  const first = pass(['select', 'package', 'simulation.forest', '--release', '1'])
  const valid = pass(['validate', 'plugins', '--stdin'], first)
  assert.deepEqual(JSON.parse(valid), plugins(needs('simulation.forest', 1)))
  const pair = pass(['compose', 'packages', '--stdin', '--with', orchard], valid)
  const all = pass(['compose', 'plugins', '-f', grove, '--with', '-'], pair)
  assert.equal(JSON.parse(all).requires.length, 3)
  const lock = pass(['resolve', 'package', '--stdin'], all)
  assert.deepEqual(JSON.parse(lock), inspect('--plugins=' + orchard, '--lock'))
  assert.equal(lock, pass(['resolve', 'plugins', '-f', orchard]))
  const report = cli(['validate', 'package', '-f', grove]).value
  assert.equal(report.valid, true)
  assert.deepEqual(report.capabilities, ['grove'])
  assert.equal(cli(['select', 'package', 'simulation.forest'], 1).error.code, 'schema.invalid')
  assert.equal(
    cli(['select', 'package', 'simulation.forest', '--release', '2'], 1).error.code,
    'plugin.version',
  )
  assert.equal(
    cli(['compose', 'plugins', '--stdin', '--with', '-'], 1, valid).error.code,
    'input.conflict',
  )
})

test('a cross-file version conflict reports both exact physical locations and preserves the inputs', async (t) => {
  const { dir, call } = await project(t)
  const file = 'first.json',
    second = 'second.yaml'
  const left = JSON.stringify(plugins(needs('genre.orchard', 1)), null, 2)
  const right = 'kind: plugins\nversion: 1\nrequires:\n  - {id: simulation.forest, version: 2}\n'
  await writeFile(join(dir, file), left)
  await writeFile(join(dir, second), right)
  const problem = call(['compose', 'plugins', '-f', file, '--with', second, '--pass-through'], 1)
  assert.equal(problem.error.code, 'plugin.conflict')
  assert.deepEqual(problem.error.path, ['requires', 1])
  assert.deepEqual(problem.error.cause.path, ['requires', 0])
  assert.deepEqual(problem.error.cause.context.chain, ['genre.orchard@1', 'simulation.forest@1'])
  const [conflict, origin] = problem.locations
  assert.equal(conflict.file, second)
  assert.deepEqual(conflict.source, ['requires', 0])
  assert.match(right.slice(conflict.start.offset, conflict.end.offset), /version: 2/)
  assert.equal(origin.file, file)
  assert.match(left.slice(origin.start.offset, origin.end.offset), /genre.orchard/)
  assert.equal(await readFile(join(dir, file), 'utf8'), left)
  assert.equal(await readFile(join(dir, second), 'utf8'), right)
  const invalid = call(
    ['resolve', 'plugins', '--stdin'],
    1,
    JSON.stringify({ ...JSON.parse(left), path: 'file:module.js' }),
  )
  assert.equal(invalid.error.code, 'schema.invalid')
  assert.equal(invalid.locations[0].file, '-')
})

test('verify compares dependency order, releases and membership and identifies the differing lock record', () => {
  const args = ['verify', 'plugins', '-f', orchard, '--against', '-']
  const lock = gamePlugins.link(plugins(needs('genre.orchard', 1))).lock
  assert.deepEqual(cli(args, 0, JSON.stringify(lock)).value, { valid: true, lock })
  const [forest, harvest, farm] = lock.packages
  for (const [list, path] of [
    [
      [forest, { ...harvest, version: 2 }, farm],
      ['packages', 1, 'version'],
    ],
    [
      [harvest, forest, farm],
      ['packages', 0, 'id'],
    ],
    [
      [forest, harvest],
      ['packages', 2],
    ],
    [
      [forest, harvest, farm, forest],
      ['packages', 3],
    ],
  ] as const) {
    const error = cli(args, 1, JSON.stringify({ ...lock, packages: list }))
    assert.equal(error.error.code, 'plugin.lockMismatch')
    assert.deepEqual(error.error.path, path)
    assert.equal(error.locations[0].file, '-')
  }
  assert.equal(
    cli(args, 1, JSON.stringify({ kind: 'plugin.lock', version: 1, packages: [] })).error.code,
    'schema.invalid',
  )
  assert.equal(
    cli(['verify', 'plugins', '--stdin', '--against', '-'], 1, '{}').error.code,
    'input.conflict',
  )
})

test('SDK plugin registries stay private to each invocation, including completion, unavailable dependencies and cycles', async () => {
  const registry = createRegistry()
  const orchard = plugin('fruit.farm', 1, needs('simulation.forest', 1))
  const garden = pluginRegistry(forest, orchard)
  const cycle = pluginRegistry(plugin('fruit.farm', 1, needs('fruit.farm', 1)))
  const raw = JSON.stringify(plugins(needs('fruit.farm', 1)))
  async function call(host: typeof garden, args: string[], read = false) {
    const env: Environment = {
      project: '.',
      permissions: read ? ['read', 'filesystem'] : ['read'],
      plugins: host,
      read: async () => (read ? raw : assert.fail('read without permission')),
    }
    return execute(parseArgv(args, registry, 'id').command, env, registry)
  }
  const args = ['resolve', 'package', '-f', 'farm.json']
  const [ok, missing, circular, blocked] = await Promise.all([
    call(garden, args, true),
    call(pluginRegistry(orchard, picking), args, true),
    call(cycle, args, true),
    call(garden, args),
  ])
  if (!ok.ok || missing.ok || circular.ok || blocked.ok) assert.fail('invalid registry access')
  assert.deepEqual(ok.value, garden.link(JSON.parse(raw)).lock)
  assert.equal(missing.error.code, 'plugin.missing')
  assert.deepEqual(missing.error.context.chain, ['fruit.farm@1', 'simulation.forest@1'])
  assert.equal(missing.locations?.[0].file, 'farm.json')
  assert.equal(circular.error.code, 'plugin.cycle')
  assert.equal(blocked.error.code, 'permission.denied')
  const other = plugin('other.forest', 1, ...forest.registrations)
  const ambiguous = pluginRegistry(
    forest,
    other,
    plugin('fruit.farm', 1, needs('simulation.forest', 1), needs('other.forest', 1)),
  )
  const collision = await call(ambiguous, args, true)
  assert.ok(!collision.ok)
  assert.equal(collision.error.code, 'plugin.ambiguous')
  assert.equal(collision.error.cause?.code, 'plugin.provider')
  const complete = await call(garden, ['complete', '--', 'describe', 'package', ''])
  assert.ok(complete.ok)
  assert.deepEqual(complete.value, ['fruit.farm', 'simulation.forest'])
  const catalog = await call(pluginRegistry(), ['get', 'packages'])
  assert.ok(catalog.ok)
  assert.deepEqual(catalog.value, pluginRegistry().catalog())
})
