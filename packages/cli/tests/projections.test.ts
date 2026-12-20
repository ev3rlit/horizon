import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  at,
  compileGame,
  component,
  entity,
  emit,
  fail,
  game,
  increment,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { cli, expedition, processRun, replay, scout } from './process.js'
import { project } from './sessions.js'

const formula = 'packages/cli/examples/scout.formula.yaml'
const predicate = 'packages/cli/examples/cold.predicate.yaml'
const atEnd = ['--at', '5.5s']
const start = ['-f', expedition, '--replay', replay]
function checkpoint() {
  const saved = processRun(['create', 'snapshot', ...start, '--at', '5s', '--pass-through'])
  assert.equal(saved.status, 0, saved.stdout)
  return saved.stdout
}

test('inspect a piped checkpoint at its cursor or a later absolute time without repeating past observations', () => {
  const raw = checkpoint()
  const inspect = ['inspect', 'entity', 'Scout', '--stdin', '--trace']
  const initial = cli(inspect, 0, raw).value
  assert.equal(initial.status.time, 5)
  assert.equal(initial.status.values.speed, 4)
  assert.deepEqual(initial.outputs, [])
  assert.deepEqual(initial.changes, [])
  const direct = cli(scout).value
  const resumed = cli([...inspect, ...atEnd], 0, raw).value
  assert.deepEqual(resumed.status, direct.status)
  assert.deepEqual(resumed.outputs, direct.outputs)
  assert.deepEqual(
    resumed.outputs.map((x: { name: string }) => x.name),
    ['cold'],
  )
  assert.deepEqual(cli([...inspect, ...atEnd], 0, raw).value, resumed)
  const early = cli([...inspect, '--at', '4s'], 1, raw)
  assert.equal(early.error.code, 'runtime.time')
  assert.deepEqual(early.observed.status, initial.status)
})

test('saved formulas and conditions share the entity query, including input and diagnostic locations', () => {
  const raw = checkpoint()
  const get = ['get', 'entities', '--stdin', '--select', 'speed,warmth', '--predicate', predicate]
  assert.equal(cli(get, 0, raw).value.matched, 0)
  assert.deepEqual(cli([...get, ...atEnd], 0, raw).value.items, [
    { id: 'Scout', values: { speed: 3.2, warmth: 40 } },
  ])
  for (const [kind, file, first, last] of [
    ['formula', formula, 15, 12.5],
    ['predicate', predicate, false, true],
  ] as const) {
    const args = [kind, 'Scout', '--expression', file]
    assert.deepEqual(
      cli(['explain', ...args, '--stdin'], 0, raw).value,
      cli(['explain', ...args, '-f', expedition]).value,
    )
    const query = ['query', ...args, '--stdin']
    assert.equal(cli(query, 0, raw).value.value, first)
    const result = cli([...query, ...atEnd], 0, raw).value
    assert.equal(result.value, last)
    assert.deepEqual(result, cli(['query', ...args, ...start, ...atEnd]).value)
  }
  const wrong = cli(
    ['get', 'entities', '--stdin'],
    1,
    JSON.stringify({ ...JSON.parse(raw), cursor: 999 }),
  )
  assert.equal(wrong.locations[0].file, '-')
  assert.ok(wrong.locations.some((location: { source: string[] }) => location.source.includes('cursor')))
})

const tower = game(
  entity(
    'West',
    component('count', 0),
    when(at(seconds(0.5)), emit('past')),
    when(at(seconds(1)), increment('count', 1), emit('warning')),
    when(at(seconds(2)), fail('heat.offline')),
  ),
  entity('East', component('count', 0), when(at(seconds(1)), increment('count', 1), emit('remote'))),
)
function savedTower() {
  const run = compileGame(tower).create()
  try {
    run.advanceTo(0.5)
    return JSON.stringify(run.snapshot(), null, 2)
  } finally {
    run.dispose()
  }
}
test('filter stopped output and changes by entity while retaining engine issues and real checkpoint coordinates', async (t) => {
  const { call, dir } = await project(t)
  const raw = savedTower()
  const file = 'tower.snapshot.json'
  await writeFile(join(dir, file), raw)
  const flags = ['-f', file, '--at', '2s', '--trace']
  const full = call(['inspect', 'snapshot', ...flags], 1)
  const result = call(['inspect', 'entity', 'West', ...flags], 1)
  assert.equal(full.error.code, 'heat.offline')
  assert.deepEqual(result.error, full.error)
  assert.deepEqual(result.locations, full.locations)
  assert.deepEqual(
    full.observed.outputs.map((row: { name: string }) => row.name),
    ['warning', 'remote'],
  )
  assert.deepEqual(
    result.observed.outputs.map((row: { name: string }) => row.name),
    ['warning'],
  )
  assert.deepEqual(
    result.observed.changes.map((row: { target: string }) => row.target),
    ['West.count'],
  )
  assert.equal(result.observed.status.values.count, 1)
  assert.equal(call(['inspect', 'entity', 'Unknown', ...flags], 1).error.code, 'entity.missing')
  const badExpression = call(
    ['query', 'formula', 'West', '-f', file, '--at', '2s', '--expression', '-'],
    1,
    '{"kind":"ref","component":"absent"}',
  )
  assert.equal(badExpression.error.code, 'observation.reference')
  assert.equal(badExpression.locations[0].file, '-')
  assert.equal(await readFile(join(dir, file), 'utf8'), raw)
})
test('read the frozen game only once and reject replay configuration before opening conflicting files', async () => {
  const registry = createRegistry()
  const raw = savedTower()
  const file = 'tower.json'
  const reads: string[] = []
  const env = {
    ...localEnvironment('.'),
    read: async (name: string) => {
      reads.push(name)
      return raw
    },
  }
  for (const [key, value] of [
    ['plugins', 'missing'],
    ['data', 'missing'],
    ['replay', 'missing'],
    ['clock', 'missing'],
    ['seed', '0'],
  ] as const) {
    const args = ['inspect', 'entity', 'West', '-f', file, '--' + key, value]
    const response = await execute(parseArgv(args, registry, 'private').command, env, registry)
    assert.ok(!response.ok)
    assert.equal(response.error.code, 'input.conflict')
    assert.deepEqual(response.error.path, ['arguments', key])
    assert.deepEqual(reads.splice(0), [file])
  }
  const response = await execute(
    parseArgv(['get', 'entities', '-f', file], registry, 'private').command,
    env,
    registry,
  )
  assert.ok(response.ok)
  assert.deepEqual(reads, [file])
})
