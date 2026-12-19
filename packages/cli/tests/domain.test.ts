import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { compileDomain, compileDomainResult, sweepSphere } from '../../../src/engine/domains/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, root } from './process.js'
import { pin, project } from './sessions.js'

const file = 'packages/cli/examples/beacon.domain.yaml'
const actions = 'packages/cli/examples/beacon.actions.yaml'
const source = readFileSync(root + file, 'utf8')
const beacon = parse(source)
const compiled = compileDomain(beacon)
test('domain validation and compilation expose the engine IR and catch broken links at the original path', () => {
  assert.equal(cli(['validate', 'domain', '-f', file]).value.valid, true)
  assert.deepEqual(cli(['compile', 'domain', '-f', file]).value, compiled.ir)
  assert.deepEqual(cli(['explain', 'domain', '-f', file]).value.graph, compiled.game.graph)
  assert.equal(cli(['get', 'schema', 'domain']).value.properties.kind.const, 'domain')
  assert.equal(cli(['inspect', 'entity', 'Beacon', '-f', file]).value.status.values.glow, 0)
  for (const invalid of [
    { ...beacon, commands: [...beacon.commands, beacon.commands[0]] },
    { ...beacon, routes: [{ ...beacon.routes[0], output: 'unknown' }] },
    { ...beacon, bodies: [{ ...beacon.bodies[0], entity: 'Missing' }] },
    {
      ...beacon,
      bindings: [
        { ...beacon.bindings[0], source: { kind: 'ref', entity: 'Beacon', component: 'lost' } },
      ],
    },
  ]) {
    const expected = compileDomainResult(invalid)
    assert.ok(!expected.ok)
    const failure = cli(['compile', 'domain', '--stdin'], 1, JSON.stringify(invalid))
    assert.deepEqual(failure.error, expected.error)
  }
})
test('a swept command resolves a component coordinate and presents each committed output once', async () => {
  const params = ['simulate', 'domain', 'touch', '-f', file, '--at', '1s', '--trace']
  const result = cli([...params, '--request-id', 'touch-1'])
  const registry = createRegistry()
  const { command } = parseArgv(params, registry, 'touch-1')
  assert.deepEqual(await execute(command, { ...localEnvironment(root), project: '.' }, registry), result)
  const { act, run } = compiled.create()
  try {
    run.advanceTo(1)
    const receipt = act('touch')
    assert.ok(receipt.ok)
    assert.deepEqual(result.value.actions, [
      { command: 'touch', time: 1, contact: receipt.value.contact },
    ])
    assert.deepEqual(result.value.outputs, receipt.value.outputs)
    assert.deepEqual(result.value.presentation, receipt.value.presentation)
    assert.deepEqual(result.value.state, run.inspect())
    assert.equal(receipt.value.contact?.fraction, 0.5)
    assert.equal(result.value.presentation.length, 2)
    const replay = cli(['replay', 'domain', '-f', file, '--actions', actions]).value
    run.advanceTo(2)
    assert.ok(act('shift').ok)
    assert.deepEqual(replay.state, run.inspect())
    assert.equal(replay.actions.length, 2)
    assert.equal(
      cli(['replay', 'domain', '-f', file, '--actions', actions, '--at', '500ms']).value.actions.length,
      0,
    )
  } finally {
    run.dispose()
  }
})
test('an action sequence preserves rejection, misses and observations made before the failure', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'beacon.yaml'), source)
  const run = (first: string, at: string) =>
    JSON.stringify([
      { at, command: first },
      { at: '1s', command: 'touch' },
    ])
  for (const [first, at, code] of [
    ['touch', '0s', 'beacon.lit'],
    ['shift', '0s', 'physics.miss'],
    ['touch', '2s', 'actions.order'],
    ['touch', '5kg', 'time.invalid'],
  ]) {
    await writeFile(join(dir, 'actions.json'), run(first, at))
    const failure = call(['replay', 'domain', '-f', 'beacon.yaml', '--actions', 'actions.json'], 1)
    assert.equal(failure.error.code, code)
    if (code === 'beacon.lit') {
      assert.equal(failure.observed.outputs.length, 1)
      assert.equal(failure.observed.state.values['Beacon.glow'], 0.25)
      assert.equal(failure.observed.presentation.length, 2)
    }
    if (code === 'physics.miss') assert.equal(failure.observed.state.values['Beacon.z'], 18)
  }
})
test('sessions rebind domain actions, reject dangling edits, and publish effects only once', async (t) => {
  const { call, session, content } = await project(t)
  const first = call(['create', 'session', 'summit', '--stdin'], 0, source).value
  const action = ['run', 'action', 'touch', ...session]
  const within = ['get', 'entities', '--within', 'sphere:0,0,0,5m', '--layer', 'default']
  assert.equal(call([...within, ...session]).value.matched, 1)
  assert.equal(call([...within, '-f', 'game.yaml'], 1).error.code, 'query.spatialDomain')
  assert.equal(
    call(['get', 'entities', '--within', 'sphere:0,0,0,5s', ...session], 1).error.code,
    'query.sphere',
  )
  assert.deepEqual(call(['get', 'actions', ...session]).value, compiled.ir.commands)
  const before = await content()
  const preview = call([...action, '--dry-run', '--read-only']).value
  assert.equal(await content(), before)
  const applied = call([...action, ...pin(first.revision)]).value
  assert.deepEqual(applied, { ...preview, applied: true })
  const { run, act } = compiled.create()
  try {
    const result = act('touch')
    assert.ok(result.ok)
    assert.deepEqual(applied.receipt, result.value)
    assert.deepEqual(call(['inspect', 'session', 'summit']).value.state, run.inspect())
    const events = call(['watch', 'events', ...session, '--filter', 'presentation.*']).value
    assert.deepEqual(
      events.events.map((item: { data: unknown }) => item.data),
      result.value.presentation,
    )
    assert.equal(call(['watch', 'events', ...session, '--filter', 'output.*']).value.events.length, 1)
  } finally {
    run.dispose()
  }
  const saved = await content()
  assert.equal(call([...action, ...pin(applied.revision)], 1).error.code, 'beacon.lit')
  const remove = JSON.stringify([{ kind: 'despawn', id: 'Beacon' }])
  assert.equal(
    call(['apply', 'changes', '--stdin', ...session, ...pin(applied.revision)], 1, remove).error.code,
    'domain.reference',
  )
  assert.equal(await content(), saved)
  const moved = call(['run', 'action', 'shift', ...session, ...pin(applied.revision)]).value
  assert.equal(call([...within, ...session]).value.matched, 0)
  assert.equal(call([...action, ...pin(moved.revision)], 1).error.code, 'physics.miss')
})
test('standalone contact queries delegate even tangent and zero-distance cases to the engine', () => {
  for (const center of [
    [0, 0, 0],
    [0, 0, 6],
    [1, 0, 2],
    [3, 0, 2],
  ] as const) {
    const input = { from: [0, 0, 0], to: [0, 0, 10], radius: 0, center, bodyRadius: 1 }
    const result = cli(['query', 'contact', '--stdin'], 0, JSON.stringify(input)).value
    assert.deepEqual(result.contact, sweepSphere([0, 0, 0], [0, 0, 10], 0, center, 1) ?? null)
  }
})
