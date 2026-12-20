import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { compileMotion, floorAt, verticalBody, withFloor } from '../../../src/engine/domains/index.js'
import { frequency, game } from '../../../src/engine/composition/index.js'
import { cadence } from '../../../src/engine/signals/index.js'
import { quantity, accelerationRange, range } from '../../../src/engine/units/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const gravity = quantity('m/s2', 4)
const acceleration = accelerationRange(0, 20)
const minHeight = range('m', -10, 500)
const height = quantity('m', 102)
const ledge = floorAt(quantity('m', 100), minHeight, 'land')
const falling = verticalBody('Stone', cadence('physics', frequency(60)), {
  height,
  gravity,
  accepts: acceleration,
})
const settled = withFloor(falling, ledge)
const plan = compileMotion(settled)
const json = (v: unknown) => JSON.stringify(v)
const body = [
  'create',
  'motion',
  'Stone',
  '--cadence',
  'physics',
  '--frequency',
  '60',
  '--height',
  'top.json',
  '--gravity',
  'gravity.json',
  '--accepts',
  'limits.json',
  '--floor',
  '-',
]
const apply = ['compose', 'motion', '-f', 'free.yaml', '--floor', '-']

test('make a reusable floor, add it to a new or existing body and recover both public endpoints', async (t) => {
  const { call, dir } = await project(t)
  for (const [name, doc] of [
    ['top', height],
    ['gravity', gravity],
    ['limits', acceleration],
    ['metres', minHeight],
  ] as const)
    await writeFile(join(dir, name + '.json'), json(doc))
  await writeFile(join(dir, 'free.yaml'), stringify(falling))
  const surface = call(
    ['create', 'floor', '--stdin', '--accepts', 'metres.json', '--impact', 'land'],
    0,
    json(ledge.height),
  ).value
  assert.deepEqual(surface, ledge)
  const created = call(body, 0, json(surface)).value
  assert.deepEqual(created, settled)
  assert.deepEqual(call(apply, 0, stringify(surface)).value, created)
  assert.equal(await readFile(join(dir, 'free.yaml'), 'utf8'), stringify(falling))
  const input = json(created)
  for (const port of ['gravity', 'floor', 'grounded'] as const)
    assert.deepEqual(call(['compile', 'motion', '--emit', port, '--stdin'], 0, input).value, plan[port])
  assert.deepEqual(
    call(['export', 'port', 'Stone.floor', '--emit', 'inlet', '--stdin'], 0, input).value,
    plan.floor,
  )
  assert.deepEqual(
    call(['export', 'port', 'Stone.grounded', '--emit', 'signal', '--stdin'], 0, input).value,
    plan.grounded,
  )
  const feature = call(['compile', 'motion', '--emit', 'feature', '--stdin'], 0, input).value
  assert.deepEqual(feature.options.floor, ledge)
  const made = call(['compile', 'game', '--stdin'], 0, json({ version: 1, compose: [feature] }))
  assert.deepEqual(made.value, game(plan.entity))
})
test('a body without a floor never emits unrelated game IR when an absent endpoint is requested', () => {
  for (const port of ['floor', 'grounded']) {
    const fail = cli(['compile', 'motion', '--emit', port, '--stdin'], 1, json(falling))
    assert.equal(fail.error.code, 'port.missing')
    assert.deepEqual(fail.error.path, ['arguments', 'emit'])
    assert.ok(!('value' in fail))
  }
})
test('the original floor document owns bad units and bounds while penetration belongs to the body height', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'free.yaml'), stringify(falling))
  for (const [doc, code, path, file] of [
    [{ ...ledge, height: quantity('s', 2) }, 'unit.mismatch', ['height'], '-'],
    [{ ...ledge, accepts: range('cm', 0, 500) }, 'unit.mismatch', ['accepts', 'unit'], '-'],
    [{ ...ledge, accepts: range('m', 0, 50) }, 'unit.outOfRange', ['height'], '-'],
    [{ ...ledge, height: quantity('m', 103) }, 'motion.penetration', ['height'], 'free.yaml'],
  ] as const) {
    const out = call(apply, 1, stringify(doc))
    assert.equal(out.error.code, code, json(out))
    assert.equal(out.locations[0].file, file)
    assert.deepEqual(out.locations[0].source, path)
  }
  const conflict = call(['create', 'floor', '--stdin', '--accepts', '-'], 1)
  assert.equal(conflict.error.code, 'input.conflict')
})
test('touchdown occurs once at the 60th step, including a resume one microsecond before impact', async (t) => {
  const { dir, call } = await project(t)
  const file = join(dir, 'landing.json')
  await writeFile(file, json(settled))
  const at = ['--at', '3s']
  const input = ['-f', 'landing.json']
  const result = call(['simulate', 'motion', ...input, ...at, '--trace']).value
  const probe = processRun([file, '--at=3s', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(probe.status, 0, probe.stdout + probe.stderr)
  const expected = JSON.parse(probe.stdout)
  assert.deepEqual(result.state, expected.state)
  assert.deepEqual(result.outputs, expected.outputs)
  assert.deepEqual(result.changes, expected.changes)
  assert.equal(result.outputs.length, 1)
  assert.equal(result.outputs[0].name, 'land')
  assert.equal(result.outputs[0].time, 1)
  assert.ok(Math.abs(result.outputs[0].value - 4) < 1e-9)
  assert.equal(result.state.values['Stone.height'], 100)
  assert.equal(result.state.values['Stone.velocity'], 0)
  assert.equal(result.state.values['Stone.grounded'], 1)
  for (const instant of ['999999us', '1s']) {
    const checkpoint = call(['create', 'snapshot', ...input, '--at', instant]).value
    const resumed = call(['inspect', 'snapshot', '--stdin', ...at], 0, json(checkpoint)).value
    assert.deepEqual(resumed.state, result.state)
    assert.deepEqual(resumed.outputs, instant === '1s' ? [] : result.outputs)
  }
})
