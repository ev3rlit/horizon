import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseArgv } from '../src/argv.js'
import { openCatalogs, querySchema, declarationReader, compileGame } from '../src/core.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, root, scout } from './process.js'

const party = {
  version: 1,
  entities: [
    ['Scout', 30, 4],
    ['Guide', 90, 8],
    ['Climber', 30, 3],
    ['Tent', 0],
  ].map(([id, heat, speed]) => ({
    kind: 'entity',
    id,
    rules: [],
    components: [
      { kind: 'component', id: 'heat', initial: heat },
      ...(speed ? [{ kind: 'component', id: 'speed', initial: speed }] : []),
    ],
    ...(id === 'Guide' && { relations: [{ kind: 'relation', id: 'leads', to: 'Climber' }] }),
  })),
  systems: [],
}
const registry = createRegistry()
async function compare(args: string[], data?: string) {
  const env = { ...localEnvironment(root, { stdin: async () => data! }), project: '.' }
  const { command } = parseArgv(args, registry, 'compare')
  const direct = await execute(command, env, registry)
  assert.equal(direct.ok, true, JSON.stringify(direct))
  const process = cli([...args, '--request-id', 'compare'], 0, data)
  assert.deepEqual(direct, process)
  return process.value
}
test('component intersection, predicate, projection, stable order, count and limit use real engine values', async () => {
  const list = [
    'get',
    'entities',
    '--stdin',
    '--with',
    'component:speed',
    '--where',
    'heat <= 30',
    '--sort',
    'heat',
    '--select',
    'speed',
    '--limit',
    '1',
  ]
  const value = await compare(list, JSON.stringify(party))
  const run = compileGame(party).prepare()
  try {
    assert.equal(run.query('heat', 'speed').length, 3)
    assert.equal(value.matched, 2)
    assert.deepEqual(value.items, [
      {
        id: 'Climber',
        values: { speed: run.read({ kind: 'ref', entity: 'Climber', component: 'speed' }) },
      },
    ])
    const relation = await compare(
      ['get', 'entities', '--stdin', '--related-to', 'entity/Guide', '--relation', 'leads'],
      JSON.stringify(party),
    )
    assert.deepEqual(
      relation.items.map((item: { id: string }) => item.id),
      [run.related('Guide', 'leads')],
    )
  } finally {
    run.dispose()
  }
  const scoutPage = await compare([
    'get',
    'entities',
    ...scout.slice(3),
    '--query',
    'packages/cli/examples/cold-party.query.yaml',
  ])
  assert.equal(scoutPage.time, 5.5)
  assert.deepEqual(scoutPage.items, [{ id: 'Scout', values: { speed: 3.2, warmth: 40 } }])
})
test('queries reject code, unknown fields, partial relations, invalid limits and ambiguous sources', () => {
  for (const [options, code] of [
    [['--where', 'heat < 31 || process.exit(0)'], 'query.predicate'],
    [['--where', 'heat < 1e999'], 'query.predicate'],
    [['--with', 'heat, ,heat'], 'schema.invalid'],
    [['--relation', 'leads'], 'query.relation'],
    [['--sort', 'missing'], 'query.component'],
    [['--limit', '0'], 'schema.invalid'],
    [['--query', 'missing.json', '--where', 'heat > 0'], 'query.conflict'],
  ] as const) {
    assert.equal(
      cli(['get', 'entities', '--stdin', ...options], 1, JSON.stringify(party)).error.code,
      code,
    )
  }
})
test('typed catalog query follows the real Front link and preserves catalog errors', async () => {
  const bundle = 'works/data/catalog.json',
    query = 'works/data/romsdalen.query.yaml'
  const catalogs = openCatalogs(JSON.parse(readFileSync(root + bundle, 'utf8')))
  const input = declarationReader(querySchema.parse).yaml(readFileSync(root + query, 'utf8'))
  const result = await compare(['query', 'catalog', '--data', bundle, '-f', query])
  assert.deepEqual(result.items, catalogs.query(input))
  assert.equal(result.items.length, 1)
  const report = await compare(['validate', 'catalog', '-f', bundle])
  assert.deepEqual(
    report.collections.map((c: { id: string }) => c.id),
    catalogs.collections,
  )
  const error = cli(
    ['query', 'catalog', '--data', bundle, '--stdin'],
    1,
    JSON.stringify({ select: { kind: 'all', collection: 'missing' }, follow: [] }),
  ).error
  assert.equal(error.code, 'catalog.query')
  assert.match(error.cause.message, /Unknown collection/)
})
test('project selection is local and explicit, invalid project roots are reported', async () => {
  const value = await compare(['get', 'contexts'])
  assert.deepEqual(
    value.contexts.map((c: { project: string }) => c.project),
    ['.'],
  )
  assert.equal(cli(['get', 'contexts', '--context', 'works']).value.contexts[0].project, 'works')
  assert.equal(
    cli(['get', 'contexts', '--context', 'works/expedition.yaml'], 1).error.code,
    'context.project',
  )
  assert.equal(cli(['get', 'contexts', '--context', 'no-such-dir'], 1).error.code, 'context.project')
  assert.equal(
    cli(['get', 'contexts', '--read-only']).value.contexts[0].permissions.includes('edit'),
    false,
  )
})
