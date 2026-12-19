import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  createRegistry,
  operation,
  type Operation,
  type Resource,
  type Permission,
  type Environment,
} from '../src/index.js'
import { help, runCli } from '../src/cli.js'

const temperature = operation({
  verb: 'report',
  effect: 'read',
  permissions: ['read'],
  summary: 'Show a station reading',
  args: z.strictObject({ station: z.string() }),
  result: z.string(),
  run(_call, args) {
    return args.station
  },
})
function moduleFor(op: Operation): Resource {
  return { kind: 'weather', aliases: ['wx'], summary: 'Station updates', operations: [op] }
}
test('ambiguous flags, inconsistent positions and missing permissions reject the whole registration', () => {
  const registry = createRegistry()
  const before = registry.list()
  const invalid: Partial<Operation>[] = [
    { verb: 'help' },
    { args: z.strictObject({ project: z.string() }) },
    { args: z.strictObject({ help: z.boolean() }) },
    { args: z.strictObject({ 'request-id': z.string() }) },
    { args: z.strictObject({ dryRun: z.boolean(), 'dry-run': z.boolean() }) },
    { positional: ['missing'] },
    { positional: ['station', 'station'] },
    { tail: 'words' },
    { positional: ['station'], tail: 'station' },
    { effect: 'edit', permissions: ['read'] },
    { previewPermissions: ['read'] },
    { effect: 'control', permissions: ['control'], previewPermissions: ['preview'] },
  ]
  for (const patch of invalid) {
    const item = moduleFor({ ...temperature, ...patch })
    assert.throws(() => registry.register(item))
    assert.deepEqual(registry.list(), before)
    assert.throws(() => registry.resource('wx'))
  }
  registry.register(moduleFor(temperature))
  assert.equal(registry.resource('wx').kind, 'weather')
})

test('registration takes ownership of policy arrays and capabilities cannot drift after registration', async () => {
  const registry = createRegistry()
  const permissions: Permission[] = ['read', 'execute']
  const positional = ['station']
  registry.register(moduleFor({ ...temperature, permissions, positional }))
  permissions.pop()
  positional[0] = 'other'
  const info = help(registry, ['report', 'wx']).commands[0]
  assert.deepEqual(info.permissions, ['read', 'execute'])
  assert.match(info.usage, /<station>/)
  assert.ok(Object.isFrozen(info.permissions))
  const denied = await runCli(['report', 'wx', 'Summit', '--json'], registry, 'test', () => ({
    project: '.',
    permissions: ['read'],
    read: async () => '',
  }))
  assert.equal(JSON.parse(denied.stdout).error.code, 'permission.denied')
})

test('preview and read handlers cannot accidentally publish through a host document port', async () => {
  let writes = 0,
    reads = 0
  const host: Environment = {
    project: '.',
    permissions: ['read', 'filesystem', 'edit', 'preview'],
    read: async () => {
      reads++
      return ''
    },
    documents: {
      revision: (s) => s,
      async check() {},
      async commit() {
        writes++
      },
    },
  }
  const args = z.strictObject({ dryRun: z.boolean().optional() })
  const registry = createRegistry({
    ...moduleFor(temperature),
    operations: [
      operation({
        verb: 'set',
        effect: 'edit',
        summary: 'Update a station',
        permissions: ['edit', 'filesystem'],
        previewPermissions: ['preview', 'filesystem'],
        args,
        result: z.boolean(),
        async run({ env }) {
          await env.documents!.commit('station.json', null, '{}')
          return true
        },
      }),
      operation({
        verb: 'inspect',
        effect: 'read',
        summary: 'Read the station',
        permissions: ['read', 'filesystem'],
        args,
        result: z.boolean(),
        async run({ env }) {
          await env.documents!.commit('station.json', null, '{}')
          return true
        },
      }),
      operation({
        verb: 'get',
        effect: 'read',
        summary: 'Read without a filesystem permission',
        permissions: ['read'],
        args,
        result: z.string(),
        async run({ env }) {
          return env.read('station.json')
        },
      }),
    ],
  })
  for (const argv of [
    ['set', 'weather', '--dry-run'],
    ['inspect', 'weather'],
    ['get', 'weather'],
  ]) {
    const res = await runCli([...argv, '--json'], registry, 's', () =>
      argv[0] === 'get' ? { ...host, permissions: ['read'] } : host,
    )
    assert.equal(res.code, 1)
    assert.equal(JSON.parse(res.stdout).error.code, 'permission.denied')
  }
  assert.equal(reads, 0)
  assert.equal(writes, 0)
  assert.equal((await runCli(['set', 'weather'], registry, 's', () => host)).code, 0)
  assert.equal(writes, 1)
})

test('only execution handlers can acquire the host worker pool and the factory retains its receiver', async () => {
  class Project {
    readonly project = '.'
    readonly permissions = ['read', 'execute'] as const
    #calls = 0
    get count() {
      return this.#calls
    }
    async read() {
      return ''
    }
    trialPool(size: number) {
      this.#calls++
      return { size, run: async () => assert.fail('this test only acquires the pool') }
    }
  }
  const host = new Project()
  for (const effect of ['read', 'execute'] as const) {
    const registry = createRegistry(
      moduleFor(
        operation({
          verb: 'report',
          effect,
          summary: 'Inspect worker capacity',
          permissions: [effect],
          args: z.strictObject({}),
          result: z.int(),
          run: ({ env }) => env.trialPool?.(2).size ?? 0,
        }),
      ),
    )
    const answer = await runCli(['report', 'wx', '--json'], registry, 'pool', () => host)
    assert.equal(answer.code, 0, answer.stdout)
    assert.equal(JSON.parse(answer.stdout).value, effect === 'execute' ? 2 : 0)
  }
  assert.equal(host.count, 1)
})

test('structured option values use the engine JSON reader, with duplicate and incomplete values rejected', async () => {
  const registry = createRegistry(
    moduleFor(
      operation({
        verb: 'report',
        effect: 'read',
        permissions: ['read'],
        summary: 'Show a station reading',
        args: z.strictObject({
          station: z.strictObject({ name: z.string() }),
          temperatures: z.array(z.number()),
        }),
        result: z.string(),
        run(_call, { station, temperatures }) {
          return station.name + ' ' + temperatures.join(',')
        },
      }),
    ),
  )
  const call = async (station: string) =>
    JSON.parse(
      (
        await runCli(
          ['report', 'wx', '--station', station, '--temperatures', '[2,-4]', '--json'],
          registry,
          'sample',
          () => ({ project: '.', permissions: ['read'], read: async () => '' }),
        )
      ).stdout,
    )
  assert.equal((await call('{"name":"Summit"}')).value, 'Summit 2,-4')
  for (const station of ['{"name":', '{"name":"camp","name":"Summit"}']) {
    const { error } = await call(station)
    assert.equal(error.code, 'input.syntax')
    assert.deepEqual(error.path, ['arguments', 'station'])
  }
})
