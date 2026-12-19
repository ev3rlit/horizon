import assert from 'node:assert/strict'
import { copyFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  compilePersistence,
  memoryStore,
  persistence,
  saveOnChange,
} from '../../../src/engine/persistence/index.js'
import {
  at,
  component,
  entity,
  fail,
  game,
  increment,
  ref,
  restoreGame,
  seconds,
  sequence,
  when,
} from '../../../src/engine/composition/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { processRun, root } from './process.js'
import { project } from './sessions.js'

const args = ['simulate', 'persistence', 'dusk', '--session', 'summit']
const config = ['-f', 'policy.yaml']
const policy = persistence(
  'northern.expedition',
  1,
  saveOnChange(ref('Scout', 'insulation'), ref('Scout', 'heat')),
)
const points = ['5s', '5.25s', '5.5s', '6s', '6s', '7s']
const steps = ['--steps', JSON.stringify(points)]
test('autosave simulation drains at explicit boundaries and returns only the latest committed checkpoint', async (t) => {
  const { dir, create, content, flags, call } = await project(t)
  const original = call(create).value
  const source = await content()
  await copyFile(root + 'packages/cli/examples/expedition.autosave.yaml', join(dir, 'policy.yaml'))
  const before = await readdir(dir)
  assert.deepEqual(call(['validate', 'persistence', ...config]).value.policies, 1)
  const simulation = [...args, ...config, ...steps, '--read-only']
  const report = call([...simulation, '--request-id', 'autosave']).value
  assert.equal(report.source.revision, original.revision)
  assert.equal(report.state.time, 7)
  assert.equal(report.revision, 2)
  assert.equal(report.savedAt, 6)
  assert.deepEqual(
    report.steps.map((s: { revision: number }) => s.revision),
    [0, 0, 1, 2, 2, 2],
  )
  const direct = compilePersistence(policy, memoryStore())
  const run = restoreGame(JSON.parse(source).checkpoint)
  try {
    const binding = direct.watch('dusk', run)
    assert.ok(binding.ok)
    for (const step of report.steps) {
      run.advanceTo(step.time)
      const flushed = await binding.value.flush()
      assert.ok(flushed.ok)
      assert.equal(flushed.value, step.revision)
    }
    assert.deepEqual(run.inspect(), report.state)
    assert.deepEqual(await binding.value.close(), { ok: true, value: 2 })
  } finally {
    run.dispose()
  }
  const saved = await direct.load('dusk')
  assert.ok(saved.ok)
  const pass = processRun([...simulation, ...flags, '--pass-through'])
  assert.equal(pass.status, 0, pass.stderr)
  assert.equal(pass.stderr, '')
  assert.deepEqual(JSON.parse(pass.stdout), saved.value)
  assert.equal(saved.value.snapshot.tick, 6000000)
  assert.equal(call(['inspect', 'save', '--stdin'], 0, pass.stdout).value.state.time, 6)
  const batch = call([...args, ...config, '--at', '7s']).value
  assert.equal(batch.revision, 1)
  assert.equal(batch.savedAt, 7)
  assert.deepEqual(batch.state, report.state)
  const registry = createRegistry()
  const { command } = parseArgv([...simulation, ...flags], registry, 'autosave')
  const result = await execute(command, localEnvironment(dir), registry)
  assert.ok(result.ok)
  assert.deepEqual(result.value, report)
  assert.equal(await content(), source)
  assert.deepEqual(await readdir(dir), before)
})
test('no changes, invalid watch bindings and time errors never publish to the project', async (t) => {
  const { create, call, content, dir, flags } = await project(t)
  call(create)
  const before = await content()
  const files = await readdir(dir)
  const policyText = JSON.stringify(policy)
  const base = [...args, '--stdin']
  const now = [...base, '--at', '5.1s']
  const still = call(now, 0, policyText).value
  assert.equal(still.revision, 0)
  assert.equal(still.savedAt, null)
  const noSave = processRun([...now, '--pass-through', ...flags], policyText)
  assert.equal(noSave.status, 1)
  assert.equal(noSave.stdout, '')
  assert.equal(call([...now, '--pass-through'], 1, policyText).error.code, 'save.missing')
  assert.equal(call(now, 1, JSON.stringify(persistence('test', 1))).error.code, 'save.noTriggers')
  const missing = call(
    now,
    1,
    JSON.stringify(persistence('test', 1, saveOnChange(ref('Scout', 'mist')))),
  )
  assert.equal(missing.error.code, 'save.unknownReference')
  assert.deepEqual(missing.locations[0].source, ['policies', 0, 'refs', 0])
  assert.equal(call([...now, ...steps], 1, policyText).error.code, 'input.conflict')
  assert.equal(call(base, 1, policyText).error.code, 'input.required')
  assert.equal(call([...base, '--steps', '["6s","5s"]'], 1, policyText).error.code, 'runtime.time')
  assert.equal(call([...base, '--steps', '["6s","later"]'], 1, policyText).error.code, 'time.invalid')
  for (const invalid of [[], Array(257).fill('5s'), '5s']) {
    call([...base, '--steps', JSON.stringify(invalid)], 1, policyText)
  }
  assert.deepEqual(await readdir(dir), files)
  assert.equal(await content(), before)
})
test('a partially committed failure reports its observed state without exporting a successful declaration', async (t) => {
  const { dir, call, content, flags } = await project(t)
  const reading = game(
    entity(
      'Beacon',
      component('charge', 9),
      when(at(seconds(1)), sequence(increment('charge', -1), fail('light.offline'))),
    ),
  )
  await writeFile(join(dir, 'beacon.json'), JSON.stringify(reading))
  call(['create', 'session', 'summit', '-f', 'beacon.json'])
  const before = await content()
  const source = JSON.stringify(persistence('ridge', 1, saveOnChange(ref('Beacon', 'charge'))))
  const target = [...args, '--stdin', '--at', '2s', '--pass-through']
  const failure = call(target, 1, source)
  assert.equal(failure.error.code, 'light.offline')
  assert.equal(failure.observed.state.values['Beacon.charge'], 8)
  assert.equal(failure.observed.applied, false)
  const process = processRun([...target, ...flags], source)
  assert.equal(process.status, 1)
  assert.equal(process.stdout, '')
  assert.equal(await content(), before)
})
