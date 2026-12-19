import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, operation, operationSchema, type Resource } from '../src/index.js'
import { help, runCli } from '../src/cli.js'

const station = (id: string, alias: string, verb = 'measure'): Resource => ({
  kind: id,
  aliases: [alias],
  summary: 'Weather records',
  schemas: { [id + '-reading']: z.number() },
  identifiers: () => ['Grove', 'Summit'],
  operations: [
    operation({
      verb,
      summary: 'Read the current temperature',
      effect: 'read',
      permissions: ['read'],
      args: z.strictObject({}),
      result: z.number(),
      id: 'required',
      run: ({ command }) => (command.resource.id === 'Summit' ? -8 : 5),
    }),
  ],
})
const wind = station('gust', 'gusts')
const snow = station('snow', 'snowfalls')
const primary = (resource: Resource): Resource => ({
  ...resource,
  operations: resource.operations.map((op) => ({ ...op, defaultResource: true })),
})
const env = () => ({ project: '.', permissions: ['read'] as const, read: async () => '' })

test('a failed extension batch has no partially visible operations, schemas, aliases or default routes', () => {
  const registry = createRegistry()
  const baseline = registry.list()
  const original = registry.resolve('inspect', 'entity').op
  let checked = 0
  const visible = {
    ...snow,
    get operations() {
      assert.deepEqual(registry.list(), baseline)
      checked++
      return snow.operations
    },
  }
  const invalid = [
    station('other', 'entities'),
    station('other', 'gusts'),
    { ...station('other', 'elsewhere'), schemas: { 'gust-reading': z.string() } },
    primary(station('other', 'elsewhere')),
    { ...station('other', 'elsewhere'), operations: [] },
    { ...station('other', 'elsewhere'), operations: [{ ...snow.operations[0], permissions: [] }] },
  ]
  for (const invalidPart of invalid) {
    assert.throws(() => registry.registerAll(primary(wind), visible, invalidPart))
    assert.deepEqual(registry.list(), baseline)
    assert.equal(registry.defaultKind('measure'), undefined)
    assert.equal(registry.schemas().has('gust-reading'), false)
    assert.equal(registry.resolve('inspect', 'entity').op, original)
  }
  assert.ok(checked >= invalid.length)
  const remove = registry.registerAll(primary(wind), visible)
  assert.equal(registry.resolve('inspect', 'entity').op, original)
  assert.equal(registry.defaultKind('measure'), 'gust')
  remove()
  assert.deepEqual(registry.list(), baseline)
})

test('extension installation and removal affect help, discovery, schemas, completion and execution together', async () => {
  const registry = createRegistry()
  const run = async (args: string[], code = 0) => {
    const result = await runCli([...args, '--json'], registry, 'weather', env)
    assert.equal(result.code, code, result.stderr || result.stdout)
    return JSON.parse(result.stdout)
  }
  const before = registry.list()
  const remove = registry.registerAll(wind, snow)
  assert.equal((await run(['measure', 'gusts', 'Summit'])).value, -8)
  assert.equal((await run(['measure', 'snow', 'Grove'])).value, 5)
  assert.deepEqual((await run(['get', 'verbs', '--resource', 'snowfalls'])).value.verbs, ['measure'])
  assert.equal((await run(['get', 'schema', 'gust-reading'])).value.type, 'number')
  assert.equal(help(registry, ['measure']).commands.length, 2)
  const completion = await runCli(['complete', '--', 'measure', 'gust', 'Su'], registry, 'weather', env)
  assert.equal(completion.code, 0)
  assert.equal(completion.stdout.trim(), 'Summit')
  assert.ok(operationSchema(registry, 'measure', 'snowfalls').properties?.arguments)
  remove()
  assert.deepEqual(registry.list(), before)
  assert.throws(() => operationSchema(registry, 'measure', 'gust'))
  assert.equal((await run(['measure', 'snowfalls', 'Grove'], 1)).error.code, 'resource.unknown')
  assert.equal(registry.schemas().has('snow-reading'), false)
  const replacement = registry.register({ ...wind, summary: 'New station' })
  remove()
  assert.equal(registry.resource('gusts').summary, 'New station')
  replacement()
})
