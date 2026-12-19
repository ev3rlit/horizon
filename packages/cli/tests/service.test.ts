import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { help, parseArgv } from '../src/argv.js'
import { runCli } from '../src/cli.js'
import { errorSchema } from '../src/core.js'
import { createRegistry, execute, operation, type Environment } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root, scout } from './process.js'

const fixture = JSON.parse(
  readFileSync(root + 'docs/features/verb-first-cli/inspect-scout.command.json', 'utf8'),
)
// The sample command uses "." for the project containing works/, even under npm --prefix.
const local = { ...localEnvironment(root), project: '.' }
const registry = createRegistry()

test('shared inspect declaration, service and command line agree, including the request ID', async () => {
  const { command } = parseArgv(scout, registry, fixture.requestId)
  assert.deepEqual(command, fixture)
  const direct = await execute(fixture, local, registry)
  assert.equal(direct.ok, true)
  const args = [...scout, '--request-id', fixture.requestId]
  assert.deepEqual(cli(args), direct)
  assert.deepEqual(cli(args), direct)
  assert.deepEqual(cli(['inspect', 'ent', ...args.slice(2)]), direct)
})

test('discovery and dynamic help use the registered argument and output schemas', () => {
  const { resources } = cli(['get', 'resources']).value
  const entity = resources.find((r: { kind: string }) => r.kind === 'entity')
  const { verbs } = cli(['get', 'verbs', '--resource', 'entity']).value
  assert.ok(verbs.includes('inspect'))
  assert.deepEqual(verbs, [...entity.verbs].sort())
  const { operations } = cli(['describe', 'resource', 'entities']).value
  const inspect = operations.find((o: { verb: string }) => o.verb === 'inspect')
  assert.equal(inspect.arguments.properties.at.type, 'string')
  assert.equal(inspect.result.properties.status.type, 'object')
  assert.ok(inspect.permissions.includes('execute'))
  assert.equal(cli(['get', 'schema', 'command']).value.properties.protocolVersion.const, '1')
  const result = processRun(['inspect', 'entity', '--help'])
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.match(result.stdout, /everlight inspect entity <id>/)
  assert.match(result.stdout, /--replay/)
})

test('extensions appear and disappear in parsing, discovery, help and execution together', async () => {
  const r = createRegistry()
  const count = r.list().length
  const weather = {
    kind: 'forecast',
    aliases: ['forecasts', 'fc'],
    summary: 'Weather reports',
    operations: [
      operation({
        verb: 'predict',
        summary: 'Predict at a station',
        id: 'required',
        args: z.strictObject({ hours: z.int().positive(), detailed: z.boolean().optional() }),
        permissions: ['read'],
        effect: 'read',
        result: z.strictObject({ station: z.string(), hours: z.int() }),
        run: ({ command }, { hours }) => ({ station: command.resource.id, hours }),
      }),
    ],
  }
  const remove = r.register(weather)
  assert.equal(r.list().length, count + 1)
  assert.equal(help(r, ['predict', 'fc']).commands[0].options[0].flag, '--hours')
  assert.throws(() => r.register({ ...weather, kind: 'other', aliases: ['fc'] }), /collision/)
  assert.throws(() => r.resource('other'))
  assert.throws(() => r.register({ ...weather, kind: 'none', aliases: [], operations: [] }))
  const params = ['predict', 'fc', 'Summit', '--hours', '2', '--detailed', '--json']
  const call = (argv: string[]) => runCli(argv, r, 'station-1', () => local)
  assert.deepEqual(JSON.parse((await call(params)).stdout).value, { station: 'Summit', hours: 2 })
  assert.deepEqual(
    JSON.parse((await call(['get', 'verbs', '--resource', 'forecasts', '--json'])).stdout).value,
    { resource: 'forecast', verbs: ['predict'] },
  )
  const invalid = JSON.parse((await call(['predict', 'fc', 'Summit', '--hours', '0', '--json'])).stdout)
  assert.deepEqual(invalid.error.path, ['arguments', 'hours'])
  remove()
  assert.equal(r.list().length, count)
  assert.throws(() => help(r, ['predict']))
  assert.equal((await call(params)).code, 1)
  r.register(weather)
  remove()
  assert.equal((await call(params)).code, 0)
})

test('malformed commands, invalid contexts and permissions fail before any file read', async () => {
  let reads = 0
  const env: Environment = {
    ...local,
    read: async () => {
      reads++
      return ''
    },
  }
  for (const [raw, code] of [
    [{ ...fixture, protocolVersion: '2' }, 'schema.invalid'],
    [{ ...fixture, requestId: '' }, 'schema.invalid'],
    [{ ...fixture, context: { ...fixture.context, project: 'other' } }, 'context.project'],
    [{ ...fixture, context: { ...fixture.context, session: 'implicit' } }, 'context.session'],
    [{ ...fixture, permissions: ['execute'] }, 'schema.invalid'],
    [{ ...fixture, resource: { kind: 'entity', id: '../Scout' } }, 'schema.invalid'],
    [{ ...fixture, arguments: { ...fixture.arguments, stdin: true } }, 'input.conflict'],
    [{ ...fixture, arguments: { ...fixture.arguments, execute: 'true' } }, 'schema.invalid'],
  ] as const) {
    const response = await execute(raw, env, registry)
    assert.ok(!response.ok)
    assert.equal(errorSchema.parse(response.error).code, code)
  }
  const restricted = { ...env, permissions: ['workspace'] as const }
  const denied = await execute(fixture, restricted, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const denial = await runCli([...scout, '--json'], registry, fixture.requestId, () => restricted)
  assert.equal(denial.code, 1)
  assert.deepEqual(JSON.parse(denial.stdout), denied)
  assert.equal(denial.stderr, '')
  assert.equal(reads, 0)
})

test('a second entity has its own declaration, values, boost and outputs', () => {
  const doc = {
    version: 1,
    compose: [
      { use: 'traveller', options: { id: 'Guide', heat: 75, pace: 6 } },
      { use: 'traveller', options: { id: 'Scout', heat: 60, pace: 4 } },
      { use: 'crosswind', options: { interval: 2, cooling: 10 } },
    ],
  }
  const result = cli(
    ['inspect', 'entity', 'Guide', '--stdin', '--trace', ...scout.slice(5)],
    0,
    JSON.stringify(doc),
  ).value
  assert.deepEqual(result.status.values, { heat: 55, insulation: 0, warmth: 55, pace: 6, speed: 6 })
  assert.deepEqual(result.outputs, [])
  assert.deepEqual(result.effects, [])
  assert.ok(result.changes.every((item: { target: string }) => item.target.startsWith('Guide.')))
})
