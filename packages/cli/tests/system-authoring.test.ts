import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  compileGame,
  compileGameResult,
  component,
  dynamic,
  entity,
  event,
  frequency,
  game,
  gameSchema,
  increment,
  matching,
  rule,
  spawn,
  systemResult,
  when,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun } from './process.js'
import { project, pin } from './sessions.js'

const query = matching('distance', 'stride')
const sprint = rule('sprint', when(frequency(2), increment('distance', 1)))
const bonus = rule('bonus', when(event('lap'), increment('distance', 3)))
const speed = unwrap(systemResult('Pace', query, sprint))
const east = entity('East', component('distance', 0), component('stride', 2))
const west = entity('West', component('distance', 5))
const create = ['create', 'system', 'Pace', '--query', JSON.stringify(query), '--stdin']
const combine = ['compose', 'system', 'Finish', '-f', 'pace.json', '--with', '-']
const check = ['validate', 'system', '--stdin']
const json = (value: unknown) => JSON.stringify(value, null, 2)
const yaml = (value: unknown) =>
  '\uFEFF# 🏃 결승선\r\n' + stringify(value, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n')

test('system templates use the game query and rule schemas, combine in order, and bind only to complete matches', async (t) => {
  const { dir, call, flags } = await project(t)
  const registry = createRegistry()
  const args = [...create, '--read-only', '--request-id', 'race']
  const raw = yaml(sprint)
  const response = cli(args, 0, raw)
  assert.deepEqual(response.value, speed)
  assert.deepEqual(
    await execute(
      parseArgv(args, registry, 'race').command,
      localEnvironment('.', { stdin: async () => raw }),
      registry,
    ),
    response,
  )
  const path = join(dir, 'pace.json')
  await writeFile(path, json(speed))
  const finish = unwrap(systemResult('Finish', query, sprint, bonus))
  assert.deepEqual(call(combine, 0, json([bonus])).value, finish)
  assert.deepEqual(call([...combine.slice(0, 2), 'Pace', ...combine.slice(3)], 0, json([])).value, speed)
  assert.equal(await readFile(path, 'utf8'), json(speed))
  const result = call(check, 0, yaml(finish)).value
  assert.deepEqual(result, { valid: true, id: 'Finish', query, rules: 2, allowEmpty: false })
  const pipe = processRun([...check, '--pass-through', ...flags], json(finish))
  assert.equal(pipe.status, 0, pipe.stderr)
  assert.deepEqual(JSON.parse(pipe.stdout), finish)
  await writeFile(join(dir, 'team.json'), json([west, east]))
  const assembled = call(['compose', 'game', '-f', 'team.json', '--with', '-'], 0, pipe.stdout).value
  const linked = compileGame(game(west, east, finish))
  assert.deepEqual(assembled, linked.ir)
  const explanation = call(['explain', 'system', 'Finish', '--stdin'], 0, json(assembled)).value
  assert.deepEqual(explanation.writes, ['East.distance'])
  const state = call(['simulate', 'game', '--stdin', '--at', '1s'], 0, json(assembled)).value.state
  assert.equal(state.values['East.distance'], 2)
  assert.equal(state.values['West.distance'], 5)
  const definition = gameSchema.shape.systems.element
  assert.deepEqual(call(['get', 'schema', 'system']).value, z.toJSONSchema(definition, { io: 'input' }))
  assert.deepEqual(
    call(['get', 'schema', 'rule']).value,
    z.toJSONSchema(definition.shape.rules.element, { io: 'input' }),
  )
})
test('a dynamic system may start without matches and acquire a real row later in a revisioned session', async (t) => {
  const { dir, call, session } = await project(t)
  const missing = call(['create', 'game', '--stdin'], 1, json(speed))
  const direct = compileGameResult(game(speed))
  assert.ok(!direct.ok)
  assert.deepEqual(missing.error, direct.error)
  assert.deepEqual(missing.locations[0].source, ['query'])
  const value = call([...create, '--allow-empty'], 0, json([sprint])).value
  assert.deepEqual(value, dynamic(speed))
  await writeFile(join(dir, 'pace.json'), json(value))
  const extra = call(combine, 0, json(bonus)).value
  assert.equal(extra.allowEmpty, true)
  const ready = call(['create', 'game', '--stdin'], 0, json(extra)).value
  const started = call(['create', 'session', 'summit', '--stdin', '--at', '125ms'], 0, json(ready)).value
  const input = spawn(east)
  const after = call(
    ['apply', 'changes', ...session, '--stdin', ...pin(started.revision)],
    0,
    json([input]),
  ).value
  const timer = call(['inspect', 'timer', 'Finish/East#sprint', ...session]).value
  assert.equal(timer.origin, 125000)
  assert.equal(timer.due, 625000)
  assert.equal(timer.session.revision, after.revision)
  const run = compileGame(ready).create()
  try {
    run.advanceTo(0.125)
    unwrap(run.edit(input))
    assert.deepEqual(call(['export', 'snapshot', ...session]).value, run.snapshot())
  } finally {
    run.dispose()
  }
})
test('system input, query, and combined rule limits stay distinct and do not misattribute a synthetic array', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'pace.json'), json({ ...speed, allowEmpty: false }))
  const bad = yaml([bonus, { ...sprint, id: '0run' }])
  const fault = call(combine, 1, bad)
  assert.equal(fault.error.code, 'schema.invalid')
  const loc = fault.locations[0]
  assert.equal(loc.file, '-')
  assert.deepEqual(loc.source, [1, 'id'])
  assert.match(bad.slice(loc.start.offset, loc.end.offset), /0run/)
  assert.equal(call(create, 1, json([])).error.code, 'schema.invalid')
  assert.equal(call([...combine, '--stdin'], 1, json(speed)).error.code, 'input.conflict')
  assert.deepEqual(
    call(['create', 'system', 'Pace', '--query', '[]', '--stdin'], 1, json(sprint)).error.path,
    ['arguments', 'query'],
  )
  assert.equal(call(create, 1, json({ ok: true, value: sprint })).error.code, 'schema.invalid')
  const extras = Array.from({ length: 128 }, () => bonus)
  const limit = call(combine, 1, json(extras))
  const invalid = systemResult('Finish', query, sprint, extras)
  assert.ok(!invalid.ok)
  assert.deepEqual(limit.error, invalid.error)
  assert.equal(limit.locations, undefined)
  assert.equal(call(combine, 0, json(bonus)).value.allowEmpty, false)
})
