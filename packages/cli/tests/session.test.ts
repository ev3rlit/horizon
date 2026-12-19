import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parseArgv } from '../src/argv.js'
import { restoreGame } from '../src/core.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { entry, root, processRun } from './process.js'
import { pin, project } from './sessions.js'

const inspect = ['inspect', 'session', 'summit']
const step = ['step', 'session', 'summit', '--at', '5.5s']
const scout = ['inspect', 'entity', 'Scout', '--session', 'summit']
test('session reconnect, preview, step, input and rollback restore real checkpoints in other processes', async (t) => {
  const { dir, call, create, flags, session, content } = await project(t)
  const projected = call([...create, '--read-only', '--dry-run']).value
  assert.deepEqual(call(['get', 'sessions']).value.sessions, [])
  const first = call(create).value
  assert.deepEqual(first, { ...projected, applied: true })
  assert.equal(first.state.time, 5)
  assert.equal(first.state.values['Scout.insulation'], 20)
  assert.equal(first.generation, 1)
  assert.deepEqual(call(['get', 'sessions']).value.sessions, ['summit'])
  const initial = await content()
  const snapshot = call(['export', 'snapshot', ...session]).value
  const stream = processRun(['export', 'snapshot', ...session, ...flags, '--pass-through'])
  assert.equal(stream.status, 0)
  assert.deepEqual(JSON.parse(stream.stdout), snapshot)
  const checkpoint = restoreGame(snapshot)
  try {
    assert.deepEqual(first.state, checkpoint.inspect())
    const preview = call([...step, '--dry-run', '--read-only']).value
    assert.equal(preview.applied, false)
    assert.equal(await content(), initial)
    const second = call([...step, ...pin(first.revision)]).value
    assert.deepEqual(second, { ...preview, applied: true })
    checkpoint.advanceTo(5.5)
    assert.deepEqual(second.state, checkpoint.inspect())
    assert.equal(second.generation, 2)
    const entity = call([...scout, '--trace']).value
    assert.equal(entity.status.values.speed, 3.2)
    assert.equal(entity.session.revision, second.revision)
    assert.deepEqual(
      entity.outputs.map((o: { name: string }) => o.name),
      ['cold'],
    )
    assert.equal(call(['get', 'entities', ...session, '--where', 'speed < 4']).value.items.length, 1)
    const registry = createRegistry()
    for (const args of [
      inspect,
      scout,
      ['get', 'entities', ...session],
      ['export', 'snapshot', ...session],
    ]) {
      const { command } = parseArgv([...args, ...flags], registry, 'reconnect')
      const direct = await execute(command, localEnvironment(dir), registry)
      assert.deepEqual(direct, call([...args, '--request-id', 'reconnect']))
    }
    const sent = call([
      'send',
      'event',
      'shelter',
      '--entity',
      'Scout',
      ...session,
      ...pin(second.revision),
    ]).value
    checkpoint.send('shelter', 1, 'Scout')
    assert.deepEqual(sent.state, checkpoint.inspect())
    const rolled = call(
      ['rollback', 'session', 'summit', '--stdin', ...pin(sent.revision)],
      0,
      JSON.stringify(snapshot),
    ).value
    assert.deepEqual(rolled.state, first.state)
    assert.ok(rolled.latest > sent.latest)
    assert.notEqual(rolled.revision, first.revision)
    assert.equal(call([...step, ...pin(first.revision)], 1).error.code, 'revision.conflict')
    assert.equal(call([...step, ...pin(rolled.revision)]).value.state.values['Scout.speed'], 3.2)
  } finally {
    checkpoint.dispose()
  }
})
test('writes require an explicit target and current revision, failures preserve the file byte for byte', async (t) => {
  const { call, create, content, session } = await project(t)
  const start = call(create).value
  const prev = await content()
  const expected = pin(start.revision)
  for (const [args, code] of [
    [create, 'revision.conflict'],
    [step, 'revision.required'],
    [[...step, ...pin('stale')], 'revision.conflict'],
    [[...step, ...expected, '--read-only'], 'permission.denied'],
    [[...step, ...session, ...expected], 'context.session'],
    [[...scout, '-f', 'game.yaml'], 'context.session'],
    [[...scout, '--at', '8s'], 'context.session'],
    [['send', 'event', 'shelter', ...expected], 'context.session'],
    [['inspect', 'session', 'missing'], 'session.unavailable'],
    [['inspect', 'session', '../summit'], 'schema.invalid'],
    [['step', 'session', 'summit', '--at', '9kg', ...expected], 'time.invalid'],
    [['apply', 'changes', '--stdin', ...session, ...expected], 'input.syntax'],
  ] as const) {
    assert.equal(call([...args], 1, '[').error.code, code, JSON.stringify(args))
    assert.equal(await content(), prev)
  }
  for (const args of [
    ['step', 'session', 'summit', '--at', '4s'],
    ['send', 'event', 'unconnected', ...session],
  ]) {
    const failed = call([...args, ...expected], 1)
    assert.equal(failed.observed.applied, false)
    assert.equal(await content(), prev)
  }
})
test('structural edits preserve an unrelated timer and effect, reject invalid references and incompatible rollbacks', async (t) => {
  const { call, create, session, content } = await project(t)
  const first = call(create).value
  const original = await content()
  const snapshot = call(['export', 'snapshot', ...session]).value
  const batch = JSON.stringify([
    {
      kind: 'spawn',
      entity: {
        kind: 'entity',
        id: 'Guide',
        components: [{ kind: 'component', id: 'pace', initial: 7 }],
        rules: [],
      },
    },
    { kind: 'connect', id: 'Scout', relation: { kind: 'relation', id: 'follows', to: 'Guide' } },
  ])
  const change = ['changes', '--stdin', ...session]
  const plan = call(['plan', ...change], 0, batch).value
  assert.deepEqual(plan.edit.spawned, ['Guide'])
  assert.deepEqual(plan, call(['apply', ...change, '--dry-run'], 0, batch).value)
  assert.equal(await content(), original)
  const applied = call(['apply', ...change, ...pin(first.revision)], 0, batch).value
  assert.deepEqual(applied, { ...plan, applied: true })
  const saved = await content()
  const read = call([
    'get',
    'entities',
    ...session,
    '--related-to',
    'Scout',
    '--relation',
    'follows',
  ]).value
  assert.deepEqual(read.items, [{ id: 'Guide', values: { pace: 7 } }])
  assert.equal(
    call(
      ['rollback', 'session', 'summit', '--stdin', ...pin(applied.revision)],
      1,
      JSON.stringify(snapshot),
    ).error.code,
    'snapshot.plan',
  )
  call(
    ['apply', ...change, ...pin(applied.revision)],
    1,
    JSON.stringify([{ kind: 'despawn', id: 'Guide' }]),
  )
  assert.equal(await content(), saved)
  const next = call([...step, ...pin(applied.revision)]).value
  assert.equal(next.state.values['Scout.insulation'], 0)
  assert.equal(next.state.values['Guide.pace'], 7)
  assert.equal(next.state.values['Scout.speed'], 3.2)
})
test('a saved scenario retains its calendar, input schedule and seed without reading source files again', async (t) => {
  const { call, dir } = await project(t)
  await copyFile(root + 'works/expedition.scenario.yaml', join(dir, 'scenario.yaml'))
  await copyFile(root + 'works/data/catalog.json', join(dir, 'data.json'))
  const source = ['-f', 'scenario.yaml', '--data', 'data.json']
  const expected = call(['simulate', 'scenario', ...source, '--at', '5.5s']).value
  const first = call(['create', 'session', 'crossing', ...source]).value
  assert.equal(first.state.time, 0)
  await writeFile(join(dir, 'scenario.yaml'), 'invalid')
  await writeFile(join(dir, 'data.json'), '[')
  const result = call([
    'step',
    'session',
    'crossing',
    '--at',
    expected.time,
    ...pin(first.revision),
  ]).value
  assert.deepEqual(result.state, expected.state)
  assert.equal(result.worldTime, expected.time)
  assert.equal(call(['export', 'snapshot', '--session', 'crossing']).value.seed, expected.seed)
})

test('concurrent sessions have one winner and bind their validated identity to the selected filename', async (t) => {
  const { dir, call, create, path, content, flags } = await project(t)
  const first = call(create).value
  const executeStep = () =>
    promisify(execFile)(
      process.execPath,
      [...entry, ...step, ...flags, ...pin(first.revision), '--json'],
      { cwd: root, timeout: 15000 },
    )
  const outcomes = await Promise.allSettled([executeStep(), executeStep()])
  assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1)
  for (const result of outcomes)
    if (result.status === 'rejected') {
      assert.equal(result.reason.code, 1)
      assert.ok(
        ['revision.conflict', 'revision.busy'].includes(JSON.parse(result.reason.stdout).error.code),
      )
    }
  assert.equal(call(inspect).value.generation, 2)
  assert.equal((await readdir(dir)).length, 3)
  await copyFile(path, join(dir, '.everlight.session.other.json'))
  assert.equal(call(['inspect', 'session', 'other'], 1).error.code, 'session.identity')
  const doc = JSON.parse(await content())
  doc.checkpoint.base = []
  await writeFile(path, JSON.stringify(doc))
  assert.equal(call(inspect, 1).error.code, 'snapshot.invalid')
})
