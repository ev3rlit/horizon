import assert from 'node:assert/strict'
import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  compilePersistence,
  memoryStore,
  persistence,
  migrate,
} from '../../../src/engine/persistence/index.js'
import {
  after,
  compileGame,
  component,
  emit,
  entity,
  event,
  game,
  increment,
  seconds,
  sequence,
  when,
} from '../../../src/engine/composition/index.js'
import { cli, processRun, root } from './process.js'
import { pin, project } from './sessions.js'

const policy = 'packages/cli/examples/expedition.persistence.yaml'
test('a portable save made from a session matches the public store and the original inspector', async (t) => {
  const { dir, call, create, session, content, flags } = await project(t)
  await copyFile(root + policy, join(dir, 'policy.yaml'))
  const original = call(create).value
  const bytes = await content()
  assert.equal(call(['validate', 'persistence', '-f', 'policy.yaml']).value.id, 'northern.expedition')
  const args = ['create', 'save', 'night', '-f', 'policy.yaml', ...session, '--read-only']
  const exported = processRun([...args, ...flags, '--pass-through'])
  assert.equal(exported.status, 0, exported.stderr)
  assert.equal(exported.stderr, '')
  const value = JSON.parse(exported.stdout)
  assert.deepEqual(call(args).value, value)
  const direct = compilePersistence(persistence('northern.expedition', 1), memoryStore())
  assert.deepEqual(await direct.save('night', { snapshot: () => JSON.parse(bytes).checkpoint }), {
    ok: true,
    value: 1,
  })
  assert.deepEqual(await direct.load('night'), { ok: true, value })
  assert.equal(value.snapshot.tick, 5000000)
  const path = join(dir, 'night.json')
  await writeFile(path, exported.stdout)
  const validation = call(['validate', 'save', '-f', 'night.json']).value
  assert.deepEqual(validation.state, original.state)
  const inspector = processRun([path, '--at=5.5s', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(inspector.status, 0, inspector.stdout)
  const { ok, ...expected } = JSON.parse(inspector.stdout)
  assert.ok(ok)
  const later = call(['inspect', 'save', '-f', 'night.json', '--at', '5.5s', '--trace'])
  assert.deepEqual(later.value, expected)
  assert.equal(later.value.state.values['Scout.speed'], 3.2)
  assert.deepEqual(
    later.value.outputs.map((item: { name: string }) => item.name),
    ['cold'],
  )
  const restored = call(['import', 'session', 'rescued', '--stdin'], 0, exported.stdout).value
  assert.deepEqual(restored.state, original.state)
  assert.equal(restored.generation, 1)
  assert.equal(restored.latest, 1)
  call(['step', 'session', 'rescued', '--at', '5.5s', ...pin(restored.revision)])
  const stream = call(['watch', 'events', '--session', 'rescued', '--filter', 'output.*']).value
  assert.equal(stream.events.length, 1)
  assert.equal(stream.events[0].event, 'output.cold')
  assert.equal(await readFile(path, 'utf8'), exported.stdout)
  assert.equal(await content(), bytes)
})

test('saved delayed tasks resume without emitting an earlier output twice', async (t) => {
  const { call } = await project(t)
  const plan = compileGame(
    game(
      entity(
        'Station',
        component('crates', 4),
        when(
          event('dispatch'),
          sequence(emit('left'), after(seconds(2), increment('crates', 1), emit('arrived'))),
        ),
      ),
    ),
  )
  const service = compilePersistence(persistence('north.transfer', 3), memoryStore())
  const run = plan.create()
  try {
    run.send('dispatch')
    run.advanceTo(1)
    assert.ok((await service.save('dawn', run)).ok)
  } finally {
    run.dispose()
  }
  const entry = await service.load('dawn')
  if (!entry.ok) assert.fail()
  const body = JSON.stringify(entry.value)
  const view = call(['inspect', 'save', '--stdin', '--at', '2s'], 0, body).value
  assert.equal(view.state.values['Station.crates'], 5)
  assert.deepEqual(
    view.outputs.map((x: { name: string }) => x.name),
    ['arrived'],
  )
  const imported = call(['import', 'session', 'morning', '--stdin'], 0, body).value
  const resumed = call(['step', 'session', 'morning', '--at', '3s', ...pin(imported.revision)]).value
  call(['step', 'session', 'morning', '--at', '4s', ...pin(resumed.revision)])
  const messages = call(['watch', 'events', '--session', 'morning', '--filter', 'output.*']).value.events
  assert.deepEqual(
    messages.map((x: { event: string }) => x.event),
    ['output.arrived'],
  )
})

test('unsupported migrations and invalid save metadata never modify an existing session', async (t) => {
  const { dir, call, create, content } = await project(t)
  const invalid = persistence('north.transfer', 2, migrate(1, 'pack.capacity'))
  const failure = cli(['validate', 'persistence', '--stdin'], 1, JSON.stringify(invalid))
  assert.equal(failure.error.code, 'save.unknownMigration')
  assert.deepEqual(failure.locations[0].source, ['policies', 0, 'operation'])
  const policyText = await readFile(root + policy, 'utf8')
  call(create)
  const before = await content()
  const entry = call(['create', 'save', 'night', '--session', 'summit', '--stdin'], 0, policyText).value
  for (const bad of [
    { ...entry, revision: 0 },
    { ...entry, version: 5 },
    { ...entry, slot: '../other' },
    { ...entry, unexpected: 'ignored' },
  ]) {
    for (const args of [
      ['validate', 'save'],
      ['inspect', 'save'],
      ['import', 'session', 'summit'],
    ]) {
      const result = call([...args, '--stdin'], 1, JSON.stringify(bad))
      assert.equal(result.error.code, 'schema.invalid')
    }
  }
  assert.equal(call(['create', 'save', 'night', '--stdin'], 1, policyText).error.code, 'context.session')
  assert.equal(
    call(['create', 'save', '../host', '--session', 'summit', '--stdin'], 1, policyText).error.code,
    'schema.invalid',
  )
  assert.equal(await content(), before)
  assert.equal(await readFile(join(dir, '.everlight.session.summit.json'), 'utf8'), before)
})
