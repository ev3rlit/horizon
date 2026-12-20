import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { stringify } from 'yaml'
import {
  component,
  cue,
  entity,
  event,
  frequency,
  game,
  payload,
  ref,
  seconds,
  set,
  when,
} from '../../../src/engine/composition/index.js'
import { axis, lattice, space, scalarField } from '../../../src/engine/field/index.js'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  convert,
  expose,
  inlet,
  lookup,
  signal,
  signals,
} from '../../../src/engine/signals/index.js'
import { range } from '../../../src/engine/units/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'
const frame = space('Ridge', 'm')
const air = scalarField(lattice(frame, axis(-10, 10, 3), axis(0, 4, 2)), 'degC', [-10, -5, 0, -2, 3, 8])
const x = signal(ref('Probe', 'x'), range('m', -10, 10), 'gps', 'Ridge')
const zed = signal(ref('Probe', 'z'), range('cm', 0, 400), 'gps', 'Ridge')
const tick = cadence('display', frequency(4))
const output = inlet(ref('Gauge', 'air'), range('K', 260, 290), tick)
const probe = expose(
  entity('Probe', component('x', 5), component('z', 200), when(event('move'), set('z', payload()))),
  x,
  zed,
)
const gauge = expose(entity('Gauge', component('air', 270)), output)
const temperature = lookup(air, x, convert(zed, 'm'))
const binding = bind(output, convert(atTick(tick, temperature), 'K'))
const sensors = game(probe, gauge)
const document = signals('Survey', sensors, binding)
const movement = [cue(seconds(0.3), 'move', 400)]
const json = (v: unknown) => JSON.stringify(v)
const yaml = (v: unknown) => stringify(v, { aliasDuplicateObjects: false })
test('retain both ordered coordinate sources in explanations and replay, exactly as the original inspector and engine do', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, 'thermometer.signals.yaml'),
    replay = join(dir, 'route.json')
  await writeFile(path, yaml(document))
  await writeFile(replay, json(movement))
  const plan = compileSignals(document)
  const main = ['signals', '-f', 'thermometer.signals.yaml']
  const explanation = call(['explain', ...main]).value
  assert.deepEqual(explanation, { links: plan.links, graph: plan.game.graph })
  assert.equal(explanation.links[0].source, 'Probe.x')
  assert.deepEqual(explanation.links[0].sources, ['Probe.x', 'Probe.z'])
  const sampler = [...main, '--replay', 'route.json', '--trace', '--at']
  const first = call(['simulate', ...sampler, '250ms'])
  assert.equal(first.value.state.values['Gauge.air'], 274.65)
  const moved = call(['replay', ...sampler, '500ms'])
  assert.equal(moved.value.state.values['Gauge.air'], 278.65)
  assert.deepEqual(moved.value.links, plan.links)
  const inspector = processRun([path, '--replay=' + replay, '--at=500ms', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(inspector.status, 0, inspector.stdout + inspector.stderr)
  assert.deepEqual({ ok: true, ...moved.value }, JSON.parse(inspector.stdout))
  const check = z.fromJSONSchema(
    cli(['get', 'schema', 'response', '--verb', 'replay', '--resource', 'signals']).value,
  )
  assert.ok(check.safeParse(moved).success)
  moved.value.links[0].sources = ['Probe.x']
  assert.equal(check.safeParse(moved).success, false)
})
test('a rejection on the second axis points back to the nested lookup source after the game was lowered', async (t) => {
  const { dir, call } = await project(t)
  const damaged = [cue(seconds(0.3), 'move', 500)]
  await writeFile(join(dir, 'probe.yaml'), yaml(document))
  const result = call(
    ['simulate', 'signals', '-f', 'probe.yaml', '--replay', '-', '--at', '500ms'],
    1,
    json(damaged),
  )
  assert.equal(result.error.code, 'signal.outOfRange', json(result))
  const mapped = compileSignals(document).sourcePath(result.error.path)
  assert.deepEqual(mapped, ['bindings', 0, 'signal', 'steps', 0, 'z', 'source'])
  assert.deepEqual(result.locations[0].source, mapped)
  assert.equal(result.locations[0].file, 'probe.yaml')
})

test('connect two independent position signals to a field and reuse the resulting signal on a display clock', async (t) => {
  const { dir, call } = await project(t)
  for (const [name, data] of [
    ['east', x],
    ['north', convert(zed, 'm')],
    ['gauge', output],
    ['field', air],
    ['sensors', sensors],
  ] as const)
    await writeFile(join(dir, name + '.json'), json(data))
  const work = ['connect', 'field', '-f', 'field.json', '--x', 'east.json', '--z']
  const reading = call([...work, '-', '--read-only'], 0, yaml(convert(zed, 'm'))).value
  assert.deepEqual(reading, temperature)
  assert.deepEqual(call([...work, 'north.json']).value, reading)
  await writeFile(join(dir, 'sample.json'), json(reading))
  const steps = convert(atTick(tick, temperature), 'K').steps.slice(1)
  const displayed = call(['compose', 'port', '-f', 'sample.json', '--with', '-'], 0, json(steps)).value
  const connected = call(
    ['connect', 'port', '--stdin', '--target', 'gauge.json'],
    0,
    json(displayed),
  ).value
  assert.deepEqual(connected, binding)
  const fromCLI = call(
    ['create', 'signals', 'Survey', '--game', 'sensors.json', '--stdin'],
    0,
    json(connected),
  )
  assert.deepEqual(fromCLI.value, document)
  const schema = z.fromJSONSchema(
    call(['get', 'schema', 'response', '--resource', 'field', '--verb', 'connect']).value,
  )
  assert.ok(schema.safeParse(call([...work, 'north.json'])).success)
  const wrong = call([...work, '-'], 0, json(zed)).value
  const unconverted = { ...binding, signal: { ...wrong, steps: [...wrong.steps, ...steps] } }
  const mismatch = call(
    ['create', 'signals', 'Survey', '--game', 'sensors.json', '--stdin'],
    1,
    json(unconverted),
  )
  assert.equal(mismatch.error.code, 'unit.mismatch')
  assert.deepEqual(mismatch.locations[0].source, ['signal', 'steps', 0, 'z', 'source', 'range', 'unit'])
})
test('lookup declaration errors identify the original operand, including the first pipeline when its step limit is reached', async (t) => {
  const { dir, call } = await project(t)
  const args = ['connect', 'field', '-f', 'air.json', '--x', 'x.json', '--z', 'z.yaml']
  const files = { 'air.json': air, 'x.json': x, 'z.yaml': convert(zed, 'm') }
  for (const [file, value] of Object.entries(files)) await writeFile(join(dir, file), json(value))
  for (const [file, doc, path] of [
    ['air.json', { ...air, values: air.values.slice(1) }, ['values']],
    ['z.yaml', { ...zed, steps: [{ kind: 'convert', to: 'bogus' }] }, ['steps', 0, 'to']],
    ['x.json', { ...x, steps: Array(16).fill({ kind: 'convert', to: 'm' }) }, ['steps']],
  ] as const) {
    await writeFile(join(dir, file), json(doc))
    const rejected = call(args, 1)
    assert.equal(rejected.locations?.[0]?.file, file, json(rejected))
    assert.deepEqual(rejected.locations[0].source, path)
    assert.ok(!('value' in rejected))
    await writeFile(join(dir, file), json(files[file]))
  }
  assert.equal(
    call(['connect', 'field', '-f', 'no.json', '--x', '-', '--z', '-'], 1).error.code,
    'input.conflict',
  )
})
