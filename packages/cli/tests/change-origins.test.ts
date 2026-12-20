import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  atRevision,
  attach,
  batch,
  component,
  entity,
  event,
  game,
  increment,
  message,
  ref,
  restoreGame,
  spawn,
  store,
  values,
  when,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'
import { pin } from './sessions.js'

const nameType = { type: 'string', minLength: 2 } as const
const named = component('Named', { type: 'struct', fields: { name: nameType } })
const citizen = entity('Citizen', named)
const guard = entity('Guard', citizen, values(named, { name: 'Ari' }))
const saved = '.everlight.session.summit.json'

test('a missing creation input points to the committed type and to the requested placement after an earlier guard', async (t) => {
  const { run, dir, session, content } = await opening(t)
  const start = (await run(['create', 'session', 'summit', '--stdin'], 0, game(guard))).value
  const before = await content()
  const ops = [atRevision(start.structureRevision), spawn(citizen)]
  const expected = restoreGame(JSON.parse(before).checkpoint)
  t.after(() => expected.dispose())
  const failed = expected.edit(ops)
  assert.equal(failed.ok, false)
  const file = JSON.stringify(ops, null, 2)
  await writeFile(join(dir, 'spawn.json'), file)
  for (const cmd of [
    ['plan', 'changes'],
    ['apply', 'changes', ...pin(start.revision)],
    ['apply', 'changes', '--dry-run'],
  ]) {
    const reply = await run([...cmd, ...session, '-f', 'spawn.json'], 1)
    assert.deepEqual(reply.error, failed.error)
    assert.equal(reply.observed.applied, false)
    const [definition, request] = reply.locations
    assert.equal(definition.file, saved)
    assert.equal(definition.match, 'exact')
    assert.deepEqual(definition.path, failed.error.path)
    assert.deepEqual(definition.source, ['checkpoint', 'game', 'types', 'Named', 'fields', 'name'])
    assert.deepEqual(JSON.parse(before.slice(definition.start.offset, definition.end.offset)), nameType)
    assert.equal(request.file, 'spawn.json')
    assert.equal(request.match, 'exact')
    assert.deepEqual(request.path, ['changes', 1, 'entity'])
    assert.deepEqual(request.source, [1, 'entity'])
    assert.deepEqual(JSON.parse(file.slice(request.start.offset, request.end.offset)), citizen)
    assert.equal(await content(), before)
  }
})

test('locate a new type inside its spawn or attachment and keep operation value paths in the edit document', async (t) => {
  const { run, session, content } = await opening(t)
  await run(['create', 'session', 'summit', '--stdin'], 0, game(entity('Town'), guard))
  const before = await content()
  const mass = component('Mass', { type: 'number', exclusiveMin: 0 })
  const plan = ['plan', 'changes', ...session, '--stdin']
  for (const [ops, path] of [
    [[spawn(entity('Stone', mass))], [0, 'entity', 'components', 0, 'schema']],
    [[attach('Town', mass)], [0, 'component', 'schema']],
    [[store(ref('Guard', 'Named', 'name'), 'X')], [0, 'value']],
  ] as const) {
    const reply = await run(plan, 1, ops)
    const entry = reply.locations[0]
    assert.equal(entry.file, '-')
    assert.deepEqual(entry.source, path)
    assert.equal(entry.match, 'exact')
    assert.deepEqual(entry.path, reply.error.path)
    assert.equal(await content(), before)
  }
})

test('a repeated new type points only to the placement named by the engine', async (t) => {
  const { run, session, content } = await opening(t)
  await run(['create', 'session', 'summit', '--stdin'], 0, game(entity('Town')))
  const before = await content()
  const mass = component('Mass', { type: 'number', exclusiveMin: 0 })
  const ops = [spawn(entity('Stone', mass)), spawn(entity('Ore', mass, values(mass, 12)))]
  const reply = await run(['plan', 'changes', ...session, '--stdin'], 1, ops)
  assert.equal(reply.error.code, 'component.input')
  assert.deepEqual(reply.error.path, ['types', 'Mass'])
  assert.equal(reply.locations.length, 1)
  assert.deepEqual(reply.locations[0].source, [0, 'entity'])
  assert.deepEqual(reply.locations[0].path, reply.error.context.request)
  assert.equal(reply.locations[0].match, 'exact')
  assert.equal(await content(), before)
})

test('a late range failure points at the actual type in the checkpoint without guessing the offending message', async (t) => {
  const { run, session, content } = await opening(t)
  const units = component('Units', { type: 'integer', min: 0, max: 10 })
  const source = game(entity('B', units, values(units, 9), when(event('credit'), increment('Units', 4))))
  const start = (await run(['create', 'session', 'summit', '--stdin'], 0, source)).value
  const before = await content()
  const ops = [atRevision(start.structureRevision), batch(message('credit', 1, 'B'))]
  const reply = await run(['apply', 'changes', ...session, ...pin(start.revision), '--stdin'], 1, ops)
  assert.equal(reply.error.code, 'field.range')
  assert.deepEqual(reply.error.path, ['types', 'Units'])
  assert.equal(reply.locations.length, 1)
  const [type] = reply.locations
  assert.equal(type.file, saved)
  assert.deepEqual(type.source, ['checkpoint', 'game', 'types', 'Units'])
  assert.deepEqual(JSON.parse(before.slice(type.start.offset, type.end.offset)), units.schema)
  assert.equal(await content(), before)
})
