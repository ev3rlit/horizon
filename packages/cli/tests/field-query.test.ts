import assert from 'node:assert/strict'
import test from 'node:test'
import {
  above,
  component,
  compileGame,
  entity,
  game,
  query,
  ref,
  values,
} from '../../../src/engine/composition/index.js'
import { createRegistry } from '../src/index.js'
import { runCli } from '../src/cli.js'
import { cli } from './process.js'

const health = component('Health', {
  type: 'struct',
  fields: {
    current: { type: 'number', default: 100 },
    stats: { type: 'struct', fields: { maximum: { type: 'number', default: 150 } } },
  },
})
const character = entity('Character', health, component('Guard', { type: 'tag' }))
const gate = entity('Gate', health, values(health, { current: 0 }))
const village = game(
  entity('Rowan', character, values(health, { current: 120 })),
  entity('Mira', character, values(health, { current: 150 })),
  gate,
  entity('Stone', component('Mass', { type: 'number', default: 10 })),
  query('Living', ['Health'], { where: above(ref('Health', ['current']), 0) }),
  query('First', ['Health'], { limit: 1 }),
)
const file = 'village.game.json'
const registry = createRegistry()
const input = JSON.stringify(village)
const get = ['get', 'entities', '-f', file]
async function run(args: string[], code = 0, query?: unknown) {
  const response = await runCli([...get, ...args, '--json'], registry, 'select', () => ({
    project: '.',
    permissions: ['read', 'execute', 'filesystem'],
    read: async (name) => {
      assert.equal(name, file)
      return input
    },
    stdin: async () => JSON.stringify(query),
  }))
  assert.equal(response.code, code, response.stderr || response.stdout)
  assert.equal(response.stderr, '')
  return JSON.parse(response.stdout)
}
test('named engine queries preserve order, membership, limits and a structured projection', async () => {
  const sim = compileGame(village).create()
  const result = cli(
    [
      'get',
      'entities',
      '--stdin',
      '--named',
      'Living',
      '--select',
      'Health.current,Health.stats.maximum',
    ],
    0,
    input,
  ).value
  assert.deepEqual(result.items, [
    { id: 'Mira', values: { 'Health.current': 150, 'Health.stats.maximum': 150 } },
    { id: 'Rowan', values: { 'Health.current': 120, 'Health.stats.maximum': 150 } },
  ])
  assert.deepEqual(
    result.items.map((row: { id: string }) => row.id),
    sim.select('Living'),
  )
  assert.deepEqual(result.query, {
    named: 'Living',
    select: [
      { component: 'Health', path: ['current'] },
      { component: 'Health', path: ['stats', 'maximum'] },
    ],
  })
  assert.deepEqual((await run(['--query', '-'], 0, result.query)).value, result)
  const first = await run(['--named', 'First', '--sort', 'Health.current:desc'])
  assert.deepEqual(
    first.value.items.map((item: { id: string }) => item.id),
    sim.select('First'),
  )
  assert.equal((await run(['--named', 'Absent'], 1)).error.code, 'query.missing')
  const complete = await runCli(
    ['complete', '--', 'get', 'entities', '-f', file, '--named', ''],
    registry,
    'names',
    () => ({
      project: '.',
      permissions: ['read', 'filesystem'],
      read: async () => input,
    }),
  )
  assert.equal(complete.code, 0, complete.stderr)
  assert.deepEqual(complete.stdout.trim().split('\n').sort(), ['First', 'Living'])
})
test('component membership includes inherited structures and tags while field filters read numeric leaves', async () => {
  const full = (await run(['--with', 'Health,Guard'])).value
  assert.equal(full.matched, 2)
  assert.deepEqual(full.items[0], {
    id: 'Rowan',
    values: { 'Health.current': 120, 'Health.stats.maximum': 150 },
  })
  assert.deepEqual((await run(['--select', 'Health', '--with', 'Guard'])).value.items, full.items)
  assert.equal((await run(['--named', 'Living', '--with', 'Mass'])).value.matched, 0)
  const filtered = (
    await run([
      '--where',
      'Health.current > 0',
      '--sort',
      'Health.current:asc',
      '--select',
      'Health.current',
      '--limit',
      '1',
    ])
  ).value
  assert.equal(filtered.matched, 2)
  assert.deepEqual(filtered.items, [{ id: 'Rowan', values: { 'Health.current': 120 } }])
  assert.deepEqual(filtered.query.where, [{ component: 'Health', path: ['current'], op: '>', value: 0 }])
  assert.deepEqual(filtered.query.sort, { component: 'Health', path: ['current'], order: 'asc' })
  assert.deepEqual((await run(['--query', '-'], 0, filtered.query)).value, filtered)
})
test('tag ordering, undeclared leaves and syntax errors never silently produce an empty match', async () => {
  for (const [args, expected] of [
    [['--sort', 'Guard'], 'query.component'],
    [['--where', 'Health > 0'], 'query.component'],
    [['--select', 'Health.unknown'], 'query.component'],
    [['--select', 'Health..current'], 'schema.invalid'],
    [['--named', 'Living', '--query', '-'], 'query.conflict'],
  ] as [string[], string][]) {
    const reply = await run(args, 1)
    assert.equal(reply.error.code, expected, JSON.stringify(reply))
  }
  const issue = await run(['--query', '-'], 1, {
    select: [{ component: 'Health', path: ['stats', 'high'] }],
  })
  assert.equal(issue.error.code, 'query.component')
  assert.deepEqual(issue.locations[0].source, ['select', 0])
  const missing = await run(['--query', '-'], 1, { named: 'Absent' })
  assert.equal(missing.error.code, 'query.missing')
  assert.deepEqual(missing.locations[0].source, ['named'])
})
