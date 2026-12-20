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
