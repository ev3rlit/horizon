import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { join } from 'node:path'
import { z } from 'zod'
import { wiringSchema } from '../../../src/engine/signals/index.js'
import { parse, stringify } from 'yaml'
import { compileScenario } from '../../../src/engine/scenario.js'
import { gameFeatures } from '../../../works/library.js'
import { cli, processRun, root } from './process.js'
import { project, pin } from './sessions.js'

const file = 'packages/cli/examples/fall.scenario.yaml'
const source = readFileSync(root + file, 'utf8')
const story = parse(source)
const result = compileScenario(story, { features: gameFeatures })
const subject = ['scenario', '-f', file]
const end = ['--at', '1s']
test('scenario graphs and replay retain authored links and agree with the reference inspector', () => {
  assert.deepEqual(cli(['validate', ...subject]).value, {
    valid: true,
    kind: 'scenario',
    entities: 3,
    systems: 0,
    links: 1,
  })
  assert.deepEqual(cli(['explain', ...subject]).value, { ...result.plan.graph, links: result.links })
  assert.deepEqual(result.links, [
    {
      index: 0,
      rule: 'Link#physics',
      source: 'Music.amplitude',
      target: 'Stone.gravity',
      output: { unit: 'm/s2', min: 2, max: 20 },
    },
  ])
  const out = processRun([file, '--at=1s', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(out.status, 0, out.stderr + out.stdout)
  const actual = cli(['replay', ...subject, ...end, '--trace']).value
  assert.deepEqual({ ok: true, ...actual }, JSON.parse(out.stdout))
  assert.deepEqual(
    cli(['simulate', ...subject, '--at', '2026-12-20T00:00:00Z', '--trace']).value,
    actual,
  )
  assert.equal(actual.state.values['Stone.height'], 97.875)
  assert.equal(actual.state.values['Stone.gravity'], 11)
  assert.deepEqual(cli(['preview', 'source', '-f', file, ...end]).value.signals, {
    bindings: 1,
    clocks: 1,
    values: [{ unit: 'm/s2', target: 'Stone.gravity', value: 11 }],
  })
  const half = cli(['simulate', ...subject, '--at', '500ms']).value
  assert.equal(half.state.values['Music.amplitude'], 0.5)
  assert.equal(half.state.values['Stone.gravity'], 2)
  assert.equal(half.state.values['Stone.height'], 99.75)
})
test('schemas distinguish authored links from standalone games', () => {
  assert.deepEqual(cli(['get', 'schema', 'wiring']).value, z.toJSONSchema(wiringSchema, { io: 'input' }))
  const command = cli(['simulate', ...subject, ...end])
  const response = (kind: string) =>
    z.fromJSONSchema(cli(['get', 'schema', 'response', '--verb', 'simulate', '--resource', kind]).value)
  const scenario = response('scenario')
  assert.ok(scenario.safeParse(command).success)
  assert.equal(scenario.safeParse({ ...command, value: { ...command.value, links: 1 } }).success, false)
  assert.equal(response('game').safeParse(command).success, false)
})
test('the lowered scenario stays self-contained with no reverse-engineered bindings or source dependencies', () => {
  const raw = processRun(['compile', ...subject, '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), result.ir)
  assert.deepEqual(cli(['compile', ...subject, '--emit', 'game']).value, result.ir.game)
  const detached = cli(['replay', 'scenario', '--stdin', ...end], 0, raw.stdout).value
  const { links, ...live } = cli(['replay', ...subject, ...end]).value
  assert.ok(links)
  assert.deepEqual(detached, live)
  assert.deepEqual(cli(['explain', 'scenario', '--stdin'], 0, raw.stdout).value, result.plan.graph)
  assert.equal('links' in cli(['validate', 'scenario', '--stdin'], 0, raw.stdout).value, false)
  assert.equal(
    cli(['verify', 'replay', '-f', file, ...end, '--against', '-'], 0, raw.stdout).value.errors,
    0,
  )
})
test('wiring faults point into the authored binding before running or committing any session', async (t) => {
  const { call, content, create, dir } = await project(t)
  call(create)
  const before = await content()
  const binding = story.wiring.bindings[0]
  const clock = structuredClone(binding)
  clock.signal.steps.shift()
  const range = structuredClone(binding)
  range.signal.steps[1].to.max = 21
  const unit = structuredClone(binding)
  unit.signal.steps[1].to.unit = 'm'
  for (const [bindings, code, path] of [
    [[binding, binding], 'signal.writer', [1, 'target', 'ref']],
    [[clock], 'signal.clock', [0, 'target', 'clock']],
    [[range], 'signal.range', [0, 'target', 'range']],
    [[unit], 'unit.mismatch', [0, 'target', 'range', 'unit']],
  ] as const) {
    const text = stringify(
      { ...story, wiring: { ...story.wiring, bindings } },
      { aliasDuplicateObjects: false },
    )
    const failure = call(['create', 'session', 'invalid', '--stdin'], 1, text)
    assert.equal(failure.error.code, code)
    assert.deepEqual(failure.error.path, ['wiring', 'bindings', ...path])
    assert.deepEqual(failure.locations[0].source, failure.error.path)
    assert.equal(failure.locations[0].file, '-')
  }
  assert.equal(await content(), before)
  assert.equal(existsSync(join(dir, '.everlight.session.invalid.json')), false)
})
test('a scheduled amplitude change survives restoring a snapshot and resuming a session on the boundary', async (t) => {
  const { call, session } = await project(t)
  const mid = ['--stdin', '--at', '500ms']
  const snapshot = call(['create', 'snapshot', ...mid], 0, source).value
  const state = call(['inspect', 'snapshot', '--stdin', ...end], 0, JSON.stringify(snapshot)).value.state
  const start = call(['create', 'session', 'summit', ...mid], 0, source).value
  assert.equal(call(['inspect', 'entity', 'Stone', ...session]).value.status.values.gravity, 2)
  call(['step', 'session', 'summit', ...end, ...pin(start.revision)])
  const resumed = call(['inspect', 'entity', 'Stone', ...session]).value
  assert.equal(resumed.status.values.gravity, 11)
  assert.equal(resumed.status.values.height, state.values['Stone.height'])
  assert.equal(resumed.status.values.height, 97.875)
})
