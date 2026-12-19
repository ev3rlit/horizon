import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  above,
  add,
  and,
  at,
  component,
  compileGame,
  derive,
  divide,
  entity,
  fail,
  game,
  ref,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { project } from './sessions.js'
import { cli, root } from './process.js'

test('an observation returns compiler counts and maps both constant and dynamic failures to the expression', async (t) => {
  const { dir, call, create, session, content } = await project(t)
  const source = game(entity('Grinder', component('grain', 0), derive('yield', add(1, 2))))
  const plan = compileGame(source)
  const input = ['-f', 'mill.json']
  await writeFile(join(dir, 'mill.json'), JSON.stringify(source))
  const graph = call(['explain', 'game', ...input]).value
  assert.deepEqual(graph, plan.graph)
  assert.deepEqual(graph.folded, { expressions: 1, predicates: 0 })
  const allowed = and(above(add(1, 2), 2), above(ref('grain'), 0))
  const compiled = plan.predicate('Grinder', allowed)
  assert.ok(compiled.ok)
  const checked = call(
    ['query', 'predicate', 'Grinder', ...input, '--expression', '-'],
    0,
    JSON.stringify(allowed),
  ).value
  assert.deepEqual(checked.folded, compiled.value.folded)
  assert.deepEqual(checked.folded, { expressions: 1, predicates: 1 })
  assert.deepEqual(checked.ir, allowed)
  for (const [term, phase] of [
    [add(3, -3), 'compile'],
    [ref('grain'), 'runtime'],
  ] as const) {
    const raw = JSON.stringify(add(2, divide(6, term)), null, 2)
    await writeFile(join(dir, 'formula.json'), raw)
    const failure = call(['query', 'formula', 'Grinder', ...input, '--expression', 'formula.json'], 1)
    assert.equal(failure.error.code, 'math.divideByZero')
    assert.equal(failure.error.phase, phase)
    assert.deepEqual(failure.error.path, ['right'])
    const [where] = failure.locations
    assert.equal(where.file, 'formula.json')
    assert.deepEqual(where.source, ['right'])
    assert.deepEqual(JSON.parse(raw.slice(where.start.offset, where.end.offset)), divide(6, term))
  }
  call(create)
  const before = await content()
  const report = call(
    ['query', 'formula', 'Scout', ...session, '--expression', '-'],
    1,
    JSON.stringify(add(2, ref('missing'))),
  )
  assert.equal(report.locations[0].file, '-')
  assert.deepEqual(report.locations[0].source, ['right'])
  const malformed = call(['query', 'formula', 'Scout', ...session, '--expression', '-'], 1, '{"kind":')
  assert.deepEqual(malformed.error.path, ['arguments', 'expression'])
  assert.equal(await content(), before)
})

test('the stopped frame retains its own primary failure and separate observation locations', async (t) => {
  const { call, dir } = await project(t)
  const data = game(entity('Port', component('count', 0), when(at(seconds(1)), fail('port.closed'))))
  await writeFile(join(dir, 'port.yaml'), stringify(data))
  const expression = above(divide(1, ref('count')), 0)
  await writeFile(join(dir, 'arrival.yaml'), stringify(expression))
  const args = ['-f', 'port.yaml', '--at', '1s']
  for (const cmd of [
    ['query', 'predicate', 'Port', '--expression', 'arrival.yaml'],
    ['get', 'entities', '--predicate', 'arrival.yaml'],
  ]) {
    const failed = call([...cmd, ...args], 1)
    assert.equal(failed.error.code, 'port.closed')
    assert.equal(failed.locations[0].file, 'port.yaml')
    assert.equal(failed.observed.observationError.code, 'math.divideByZero')
    assert.equal(failed.observed.observationLocations[0].file, 'arrival.yaml')
    assert.deepEqual(failed.observed.observationLocations[0].source, ['left'])
    assert.equal(failed.observed.state.time, 1)
  }
})

test('condition and combined entity-query diagnostics keep the engine path and select the right document segment', async (t) => {
  const { dir, call } = await project(t)
  const source = ['get', 'entities', '-f', 'game.yaml']
  const predicate = above(add(1, ref('missing')), 0)
  const where = [{ component: 'heat', op: '>', value: 0 }]
  for (const combined of [false, true]) {
    for (const embedded of [false, true]) {
      const query = { predicate, ...(combined && { where }) }
      const text = JSON.stringify(embedded ? query : predicate, null, 2)
      const name = embedded ? 'full.json' : 'condition.json'
      await writeFile(join(dir, name), text)
      const args = embedded
        ? ['--query', name]
        : ['--predicate', name, ...(combined ? ['--where', 'heat > 0'] : [])]
      const result = call([...source, ...args], 1)
      assert.equal(result.error.code, 'observation.reference')
      assert.deepEqual(result.error.path, [...(combined ? ['conditions', 1] : []), 'left', 'right'])
      const [whereAt] = result.locations
      assert.equal(whereAt.file, name)
      assert.deepEqual(whereAt.source, [...(embedded ? ['predicate'] : []), 'left', 'right'])
      assert.deepEqual(JSON.parse(text.slice(whereAt.start.offset, whereAt.end.offset)), ref('missing'))
    }
  }
  for (const [query, expected] of [
    [{ with: ['heat', 'gone'] }, ['with', 1]],
    [{ sort: { component: 'gone', order: 'asc' } }, ['sort', 'component']],
    [{ select: ['heat', 'gone'] }, ['select', 1]],
    [{ where: [{ component: 'gone', op: '>', value: 2 }] }, ['where', 0, 'component']],
    [{ related: { entity: 'Missing', relation: 'leads' } }, ['related', 'entity']],
    [{ related: { entity: 'Scout', relation: 'absent' } }, ['related', 'relation']],
    [{ within: { kind: 'sphere', center: [0, 0, 0], radius: 2 } }, ['within']],
    [{ predicate: { kind: 'bad' } }, ['predicate', 'kind']],
    [{ limit: -1 }, ['limit']],
  ] as const) {
    await writeFile(join(dir, 'full.json'), JSON.stringify(query))
    const error = call([...source, '--query', 'full.json'], 1)
    assert.equal(error.locations[0].file, 'full.json')
    assert.deepEqual(error.locations[0].source, expected)
  }
})

test('a bad command selector never points into an unrelated expression', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'condition.json'), JSON.stringify(above(ref('heat'), 0)))
  for (const [args, code] of [
    [['query', 'predicate', 'Missing', '--expression', 'condition.json'], 'observation.reference'],
    [['get', 'entities', '--predicate', 'condition.json', '--sort', 'missing'], 'query.component'],
  ] as const) {
    const error = call([...args, '-f', 'game.yaml'], 1)
    assert.equal(error.error.code, code)
    assert.equal(error.locations, undefined)
  }
  await writeFile(join(dir, 'condition.json'), '{"kind":"bad"}')
  const invalid = call(['get', 'entities', '--predicate', 'condition.json', '-f', 'game.yaml'], 1)
  assert.deepEqual(invalid.error.path, ['arguments', 'predicate', 'kind'])
  assert.deepEqual(invalid.locations[0].source, ['kind'])
})

test('catalog diagnostics belong to the query or to its separate bundle', async (t) => {
  const { dir, call } = await project(t)
  const query = await readFile(root + 'works/data/romsdalen.query.yaml', 'utf8')
  await writeFile(join(dir, 'route.yaml'), query)
  await writeFile(join(dir, 'bad.json'), '{"version":0}')
  const args = ['query', 'catalog', '--data', 'bad.json']
  assert.equal(call([...args, '-f', 'route.yaml'], 1).locations[0].file, 'bad.json')
  assert.equal(call([...args, '--stdin'], 1, 'select: false').locations[0].file, '-')
  assert.equal(cli(['validate', 'catalog', '--stdin'], 1, 'version: 0').locations[0].file, '-')
  const unknown = cli(
    ['query', 'catalog', '--data', 'works/data/catalog.json', '--stdin'],
    1,
    'select: {kind: all, collection: Missing}\nfollow: []',
  )
  assert.equal(unknown.error.code, 'catalog.query')
  assert.equal(unknown.locations[0].file, '-')
  assert.equal(unknown.locations[1].code, unknown.error.cause.code)
})
