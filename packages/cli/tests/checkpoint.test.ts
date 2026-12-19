import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  after,
  atomic,
  compileGame,
  component,
  emit,
  entity,
  event,
  every,
  fail,
  game,
  increment,
  onError,
  parallel,
  payload,
  recover,
  ref,
  reject,
  rule,
  seconds,
  sequence,
  when,
  type Output,
} from '../../../src/engine/composition/index.js'
import { project, pin } from './sessions.js'
import { processRun } from './process.js'

async function lift(t: TestContext, handle: boolean) {
  const p = await project(t)
  const doors = parallel(
    after(seconds(2), reject('door.stuck')),
    after(seconds(1), increment('floor', 1)),
    after(seconds(2), fail('cable.offline')),
    after(seconds(3), emit('arrived')),
  )
  const action = handle
    ? recover(doors, onError('parallel.failed', after(seconds(0.25), emit('alert', payload()))))
    : doors
  const source = game(
    entity(
      'Lift',
      component('floor', 1),
      rule('service', when(event('call'), sequence(action, emit('closed', ref('floor'))))),
      rule('sensor', when(every(seconds(5)), emit('ping'))),
    ),
  )
  const inputs = [{ at: 0, event: 'call', value: 6, entity: 'Lift' }]
  await writeFile(join(p.dir, 'lift.json'), JSON.stringify(source))
  await writeFile(join(p.dir, 'inputs.json'), JSON.stringify(inputs))
  const log: Output[] = []
  const run = compileGame(source).prepare({ inputs, onEmit: (o) => log.push(o) })
  t.after(() => run.dispose())
  run.advanceTo(1.5)
  const first = p.call([
    'create',
    'session',
    'summit',
    '-f',
    'lift.json',
    '--replay',
    'inputs.json',
    '--at',
    '1.5s',
  ]).value
  const checkpoint = p.call(['export', 'snapshot', ...p.session]).value
  assert.deepEqual(checkpoint, run.snapshot())
  assert.equal(first.state.values['Lift.floor'], 2)
  assert.deepEqual(first.state, run.inspect())
  return { ...p, first, checkpoint, run, log }
}

test('delayed peers at the same instant survive reconnect and a failed step does not publish', async (t) => {
  const { call, session, content, run, first } = await lift(t, false)
  const before = await content()
  const expected = run.tryAdvanceTo(4)
  assert.ok(!expected.ok)
  const step = ['step', 'session', 'summit', '--at', '4s', ...pin(first.revision)]
  const failed = call(step, 1)
  assert.deepEqual(failed.error, expected.error)
  assert.deepEqual(failed.observed.state, run.inspect())
  assert.equal(failed.observed.state.time, 2)
  const report = call(['explain', 'error', '--stdin'], 0, JSON.stringify(failed)).value
  assert.deepEqual(report.diagnostics[0].branches, ['failed', 'completed', 'failed', 'pending'])
  assert.deepEqual(
    report.diagnostics.map((d: { code: string }) => d.code),
    ['parallel.failed', 'door.stuck', 'cable.offline'],
  )
  assert.deepEqual(call([...step, '--dry-run'], 1).error, expected.error)
  assert.equal(await content(), before)
  assert.deepEqual(
    call(['watch', 'events', ...session, '--after', String(first.latest)]).value.events,
    [],
  )
})

test('validate and import checkpoint preserve recovery and resume a detached branch exactly once', async (t) => {
  const { call, flags, run, log, content, checkpoint } = await lift(t, true)
  const before = await content()
  const raw = JSON.stringify(checkpoint)
  const validate = ['validate', 'snapshot', '--stdin']
  assert.equal(call(validate, 0, raw).value.valid, true)
  const pass = processRun([...validate, ...flags, '--pass-through'], raw)
  assert.deepEqual(JSON.parse(pass.stdout), checkpoint)
  const args = ['import', 'session', 'rescue', '--stdin']
  const preview = call([...args, '--dry-run', '--read-only'], 0, pass.stdout).value
  assert.deepEqual(call(['get', 'sessions']).value.sessions, ['summit'])
  const created = call(args, 0, pass.stdout).value
  assert.deepEqual(created, { ...preview, applied: true })
  assert.equal(created.generation, 1)
  assert.equal(created.latest, 1)
  assert.equal(call(args, 1, raw).error.code, 'revision.conflict')
  let revision = created.revision
  for (const at of [2.1, 2.25, 4]) {
    run.advanceTo(at)
    const value = call(['step', 'session', 'rescue', '--at', at + 's', ...pin(revision)]).value
    revision = value.revision
    assert.deepEqual(value.state, run.inspect())
    assert.deepEqual(call(['export', 'snapshot', '--session', 'rescue']).value, run.snapshot())
  }
  const watched = call(['watch', 'events', '--session', 'rescue', '--filter', 'output.*']).value
  assert.deepEqual(
    watched.events.map((o: { data: unknown }) => o.data),
    log,
  )
  assert.deepEqual(
    log.map((o) => [o.name, o.value]),
    [
      ['alert', 6],
      ['closed', 2],
    ],
  )
  assert.equal(await content(), before)
})

test('owner mismatch fails engine validation, import and rollback without mutating either session', async (t) => {
  const { call, content, checkpoint, first } = await lift(t, true)
  const before = await content()
  checkpoint.flow.waits[0].owner = checkpoint.timers[0].rule
  const raw = JSON.stringify(checkpoint)
  for (const args of [
    ['validate', 'snapshot'],
    ['inspect', 'snapshot'],
    ['import', 'session', 'invalid'],
    ['rollback', 'session', 'summit', ...pin(first.revision)],
  ]) {
    const { error } = call([...args, '--stdin'], 1, raw)
    assert.equal(error.phase, 'validation')
    assert.equal(error.path[0], 'flow')
  }
  assert.equal(await content(), before)
  assert.deepEqual(call(['get', 'sessions']).value.sessions, ['summit'])
})

test('the engine reports partial input effects but the CLI publishes neither failed candidate', async (t) => {
  const { call, content, session } = await project(t)
  const attempt = sequence(increment('calls', 1), emit('signal'), reject('lift.busy'))
  const source = game(
    entity(
      'Lift',
      component('calls', 0),
      when(event('local'), attempt),
      when(event('guarded'), atomic(attempt)),
    ),
  )
  const first = call(['create', 'session', 'summit', '--stdin'], 0, JSON.stringify(source)).value
  const before = await content()
  for (const [name, committed] of [
    ['local', true],
    ['guarded', false],
  ] as const) {
    const failed = call(['send', 'event', name, ...session, ...pin(first.revision)], 1)
    assert.equal(failed.error.context.committed, committed)
    assert.equal(failed.observed.state.values['Lift.calls'], Number(committed))
    assert.equal(failed.observed.applied, false)
    assert.equal(await content(), before)
    const report = call(['explain', 'error', '--stdin'], 0, JSON.stringify(failed)).value
    assert.equal(report.diagnostics[0].context.committed, committed)
  }
  assert.deepEqual(
    call(['watch', 'events', ...session, '--after', String(first.latest)]).value.events,
    [],
  )
})
