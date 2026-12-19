import assert from 'node:assert/strict'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  behavior,
  compileBehavior,
  consider,
  selector,
  perform,
  onRejection,
} from '../../../src/engine/ai/index.js'
import {
  above,
  component,
  emit,
  entity,
  event,
  increment,
  when,
  sequence,
  reject,
  ref,
} from '../../../src/engine/composition/index.js'
import { compileDomain, domain, command } from '../../../src/engine/domains/index.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/cli.js'
import { cli, processRun, root } from './process.js'
import { project, pin } from './sessions.js'

const file = 'packages/cli/examples/beacon.behavior.yaml'
const stage = 'packages/cli/examples/beacon.domain.yaml'
const source = parse(await readFile(root + file, 'utf8'))
const beacon = compileDomain(parse(await readFile(root + stage, 'utf8')))
const driver = compileBehavior(source, beacon)
const args = ['behavior', '-f', file, '--domain', stage]

test('validate and simulate a behavior using inspector, SDK and direct engine semantics', async () => {
  const checked = cli(['validate', ...args]).value
  assert.equal(checked.valid, true)
  assert.deepEqual(checked.commands, driver.commands)
  assert.deepEqual(checked.reads, driver.reads)
  assert.deepEqual(cli(['compile', ...args]).value, driver.ir)
  const inspector = processRun([stage, '--behavior=' + file, '--at=500ms', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(inspector.status, 0, inspector.stderr)
  const { ok, value, ...observed } = JSON.parse(inspector.stdout)
  assert.equal(ok, true)
  const argv = ['simulate', ...args, '--at', '500ms', '--trace', '--request-id', 'choose']
  const response = cli(argv)
  assert.deepEqual(response.value, { ...observed, decision: value })
  const registry = createRegistry()
  const env = { ...localEnvironment(root), project: '.' }
  assert.deepEqual(await execute(parseArgv(argv, registry, 'choose').command, env, registry), response)
  const direct = beacon.create()
  try {
    direct.run.advanceTo(0.5)
    assert.deepEqual(driver.connect(direct.run).step(), { ok: true, value: response.value.decision })
    assert.deepEqual(response.value.state, direct.run.inspect())
    assert.deepEqual(
      response.value.decision.receipt.presentation.map((r: { route: { kind: string } }) => r.route.kind),
      ['tone', 'flash'],
    )
  } finally {
    direct.run.dispose()
  }
})

test('session steps preserve decisions, stop on idle and only publish once at an explicit revision', async (t) => {
  const { dir, call, session, content } = await project(t)
  await copyFile(root + file, join(dir, 'driver.yaml'))
  await copyFile(root + stage, join(dir, 'beacon.yaml'))
  let current = call(['create', 'session', 'summit', '-f', 'beacon.yaml']).value
  const start = current
  const direct = beacon.create()
  try {
    const agent = driver.connect(direct.run)
    const run = ['run', 'behavior', '-f', 'driver.yaml', ...session]
    assert.equal(call(run, 1).error.code, 'revision.required')
    assert.equal(call([...run, '--read-only'], 1).error.code, 'permission.denied')
    for (const command of ['touch', 'shift']) {
      const before = await content()
      const attempt = agent.step()
      assert.ok(attempt.ok)
      const preview = call([...run, '--dry-run', '--read-only']).value
      assert.deepEqual(preview.decision, attempt.value)
      assert.equal(await content(), before)
      current = call([...run, ...pin(current.revision)]).value
      assert.deepEqual(current, { ...preview, applied: true })
      assert.deepEqual(current.state, direct.run.inspect())
      assert.equal(current.state.time, 0)
      assert.equal(current.decision.receipt.command, command)
      assert.equal(call([...run, ...pin(start.revision)], 1).error.code, 'revision.conflict')
    }
    assert.equal(current.decision.attempts[0].error.code, 'beacon.lit')
    assert.equal(current.decision.attempts[0].error.context.committed, false)
    const saved = await content()
    const idle = call([...run, ...pin(current.revision)], 1)
    assert.equal(idle.error.code, 'behavior.idle')
    assert.equal(idle.observed.applied, false)
    assert.equal(await content(), saved)
    const watched = call(['watch', 'events', ...session, '--filter', 'behavior.*']).value
    assert.deepEqual(
      watched.events.map((item: { data: { command: string } }) => item.data.command),
      ['touch', 'shift'],
    )
  } finally {
    direct.run.dispose()
  }
})

test('unreachable branches are checked and a partially committed rejection cannot trigger a retry', async (t) => {
  const { call, dir, session, content } = await project(t)
  const rig = domain(
    entity(
      'Winch',
      component('energy', 4),
      when(event('pull'), sequence(increment('energy', -2), reject('cable.locked'))),
      when(event('brake'), emit('stopped')),
    ),
    command('pull', 'pull', 'Winch'),
    command('brake', 'brake', 'Winch'),
  )
  await writeFile(join(dir, 'rig.json'), JSON.stringify(rig))
  const retry = behavior('Winch', onRejection(perform('pull'), 'cable.locked', perform('brake')))
  const bad = behavior(
    'Winch',
    selector(perform('pull'), consider(above(ref('energy'), 40), perform('fly'))),
  )
  const params = ['behavior', '--stdin', '--domain', 'rig.json']
  const invalid = call(['validate', ...params], 1, JSON.stringify(bad))
  assert.equal(invalid.error.code, 'behavior.command')
  assert.deepEqual(invalid.error.path, ['root', 'choices', 1, 'action', 'command'])
  const failure = call(['simulate', ...params], 1, JSON.stringify(retry))
  assert.equal(failure.error.context.committed, true)
  assert.equal(failure.observed.state.values['Winch.energy'], 2)
  assert.deepEqual(failure.observed.outputs, [])
  const { revision } = call(['create', 'session', 'summit', '-f', 'rig.json']).value
  const before = await content()
  const step = call(
    ['run', 'behavior', '--stdin', ...session, ...pin(revision)],
    1,
    JSON.stringify(retry),
  )
  assert.deepEqual(step.error, failure.error)
  assert.equal(step.observed.applied, false)
  assert.equal(await content(), before)
})
