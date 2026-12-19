import assert from 'node:assert/strict'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { z } from 'zod'
import {
  above,
  add,
  below,
  compileGame,
  component,
  conditionSchema,
  divide,
  entity,
  expressionSchema,
  event,
  when,
  reject,
  game,
  magnitude,
  or,
  payload,
  ref,
  related,
  relation,
  seconds,
  sine,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/cli.js'
import { cli, root, scout, processRun } from './process.js'
import { project, pin } from './sessions.js'

const formula = 'packages/cli/examples/scout.formula.yaml'
const predicate = 'packages/cli/examples/cold.predicate.yaml'
test('entity comparisons, user conditions and formulas follow the same Scout clock and engine schemas', () => {
  for (const [time, value, cold] of [
    ['5s', 15, false],
    ['5.5s', 12.5, true],
  ] as const) {
    const args = [...scout.slice(3, -1), time]
    assert.equal(cli(['query', 'formula', 'Scout', ...args, '--expression', formula]).value.value, value)
    assert.equal(
      cli(['query', 'predicate', 'Scout', ...args, '--expression', predicate]).value.value,
      cold,
    )
    const page = cli([
      'get',
      'entities',
      ...args,
      '--where',
      'heat <= 40',
      '--predicate',
      predicate,
    ]).value
    assert.equal(page.matched, Number(cold))
  }
  for (const [kind, schema] of [
    ['formula', expressionSchema],
    ['predicate', conditionSchema],
  ] as const)
    assert.deepEqual(cli(['get', 'schema', kind]).value, z.toJSONSchema(schema, { io: 'input' }))
})

test('dependency explanations and relation bindings agree with a public calculation and direct SDK calls', async (t) => {
  const { call, dir, flags } = await project(t)
  const source = game(
    entity('Climber', component('x', 3), relation('guide', 'Leader')),
    entity('Leader', component('y', 4)),
  )
  const expression = add(magnitude(ref('x'), related('guide', 'y')), sine(seconds(4)))
  const compiled = compileGame(source)
  const observation = compiled.formula('Climber', expression)
  assert.ok(observation.ok)
  const { evaluate, ...details } = observation.value
  await writeFile(join(dir, 'party.json'), JSON.stringify(source))
  const args = ['formula', 'Climber', '-f', 'party.json', '--expression', '-']
  const input = JSON.stringify(expression)
  const actual = call(['explain', ...args], 0, input).value
  assert.deepEqual(actual, { kind: 'formula', entity: 'Climber', ...details })
  assert.deepEqual(actual.reads, ['Climber.x', 'Leader.y', '$time'])
  assert.equal(actual.operations[0].id, 'math.magnitude')
  const cmd = ['query', ...args, '--at', '1s', '--request-id', 'observe']
  const registry = createRegistry()
  const response = await execute(
    parseArgv([...cmd, ...flags], registry, 'observe').command,
    localEnvironment(dir, { stdin: async () => input }),
    registry,
  )
  assert.deepEqual(response, call(cmd, 0, input))
  const run = compiled.prepare()
  try {
    run.advanceTo(1)
    const expected = evaluate(run)
    assert.ok(response.ok && expected.ok)
    assert.deepEqual(response.value, { ...actual, time: 1, value: expected.value })
  } finally {
    run.dispose()
  }
})

test('read-only queries share session time, cannot change observations, and reject arbitrary input', async (t) => {
  const { create, session, call, dir, content, flags } = await project(t)
  await copyFile(join(root, predicate), join(dir, 'slow.yaml'))
  const first = call(create).value
  const before = await content()
  const args = ['query', 'predicate', 'Scout', ...session, '--expression', 'slow.yaml', '--read-only']
  const result = call(args).value
  assert.equal(result.value, false)
  assert.equal(result.session.revision, first.revision)
  assert.equal(await content(), before)
  call(['step', 'session', 'summit', '--at', '5.5s', ...pin(first.revision)])
  const after = await content()
  assert.equal(call(args).value.value, true)
  assert.equal(call([...args, '--at', '8s'], 1).error.code, 'context.session')
  const test = ['query', 'formula', 'Scout', ...session, '--expression', '-']
  const observation = (source: unknown, status = 0) => call(test, status, JSON.stringify(source))
  assert.equal(observation(divide(1, ref('insulation')), 1).error.code, 'math.divideByZero')
  assert.equal(observation(payload(), 1).error.phase, 'compile')
  assert.deepEqual(observation(add(1, ref('missing')), 1).error.path, ['right'])
  assert.equal(observation('process.exit(0)', 1).ok, false)
  const safe = or(below(ref('speed'), 4), above(divide(1, ref('insulation')), 0))
  assert.equal(
    call(['query', 'predicate', 'Scout', ...session, '--expression', '-'], 0, JSON.stringify(safe)).value
      .value,
    true,
  )
  const conflict = processRun([
    'query',
    'predicate',
    'Scout',
    '--stdin',
    '--expression',
    '-',
    ...flags,
    '--json',
  ])
  assert.equal(JSON.parse(conflict.stdout).error.code, 'input.conflict')
  assert.equal(await content(), after)
})

test('a failed observation cannot replace a preceding engine failure', async (t) => {
  const { call, dir } = await project(t)
  const source = game(
    entity('Gate', component('remaining', 0), when(event('arrive'), reject('gate.closed'))),
  )
  await writeFile(join(dir, 'gate.json'), JSON.stringify(source))
  await writeFile(
    join(dir, 'arrival.json'),
    JSON.stringify([{ at: 1, event: 'arrive', entity: 'Gate' }]),
  )
  const failed = call(
    ['query', 'formula', 'Gate', '-f', 'gate.json', '--replay', 'arrival.json', '--expression', '-'],
    1,
    JSON.stringify(divide(1, ref('remaining'))),
  )
  assert.equal(failed.error.code, 'gate.closed')
  assert.equal(failed.observed.observationError.code, 'math.divideByZero')
  assert.equal(failed.observed.state.time, 1)
})
