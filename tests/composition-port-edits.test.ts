import test from 'node:test'
import assert from 'node:assert/strict'
import {
  add,
  attach,
  bounds,
  compileGame,
  compileGameResult,
  component,
  derive,
  despawn,
  detach,
  entity,
  err,
  event,
  frequency,
  game,
  issue,
  multiply,
  ok,
  ref,
  rule,
  set,
  spawn,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { audioMeter, compileMeter, compileMotion, verticalBody } from '../packages/engine/src/domains'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  expose,
  inlet,
  remap,
  signal,
  signals,
  requiresPorts,
  requiresPortsResult,
} from '../packages/engine/src/signals'
import { accelerationRange, normalized, quantity, range } from '../packages/engine/src/units'

const pc = cadence('physics', frequency(60)),
  ac = cadence('recording', frequency(2))
const meter = compileMeter(audioMeter('Music', ac))
const shape = {
  height: quantity('m', 100),
  gravity: quantity('m/s2', 4),
  accepts: accelerationRange(0, 20),
}
const body = compileMotion(verticalBody('Rock', pc, shape))
const pressure = remap(atTick(pc, meter.amplitude), normalized(), accelerationRange(2, 20))
const plan = compileSignals(
  signals('Link', game(meter.entity, body.entity), bind(body.gravity, pressure)),
)
const original = plan.game.ir
const target = ref('Rock', 'gravity')
const legacy = component('gravity', 1, bounds(0, 1))
const missing = [detach('Rock', 'gravity'), attach('Rock', legacy)]
const altered = (replacement: ReturnType<typeof inlet> | ReturnType<typeof signal>) =>
  expose(entity('Rock', component('gravity', 1)), replacement).components[0]
function fail(result: Result<unknown>, code: string, path: readonly (string | number)[]) {
  if (result.ok) assert.fail('expected ' + code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  assert.deepEqual(result.error.path, path)
  assert.deepEqual(result.error, JSON.parse(JSON.stringify(result.error)))
  return result.error
}

test('Compiled dependencies survive deployment, structural edits and restoration. Refused changes keep every observer and timer', () => {
  const delivered = compileGame(JSON.parse(JSON.stringify(original)))
  const run = delivered.create()
  run.send('amplitudeSample', { level: 0.5 }, 'Music')
  run.advanceTo(0.5)
  const checkpoint = run.snapshot()
  const control = delivered.restore(checkpoint)
  const watching: number[] = []
  const stop = run.subscribe(target, (v) => watching.push(v))
  const reader = run.reader(target)
  for (const [part, code, tail] of [
    [legacy, 'signal.unpublished', []],
    [altered(inlet(target, range('m', 0, 20), pc)), 'unit.mismatch', ['range', 'unit']],
    [altered(inlet(target, accelerationRange(0, 12), pc)), 'signal.contract', ['range', 'max']],
    [altered(inlet(target, shape.accepts, pc, 'local')), 'signal.space', ['space']],
    [altered(inlet(target, shape.accepts, cadence('other', frequency(30)))), 'signal.clock', ['clock']],
    [altered(signal(target, shape.accepts, pc)), 'signal.direction', ['direction']],
  ] as const) {
    fail(run.edit(detach('Rock', 'gravity'), attach('Rock', part)), code, [
      'changes',
      1,
      'component',
      'port',
      ...tail,
    ])
    assert.deepEqual(run.snapshot(), checkpoint)
    assert.deepEqual(watching, [])
    assert.equal(reader(), 11)
  }
  const opposite = entity('Music', component('amplitude', 0.8))
  const outOfRange = { ...component('gravity', 22), port: body.entity.components[2].port }
  fail(run.edit(detach('Rock', 'gravity'), attach('Rock', outOfRange)), 'unit.outOfRange', [
    'changes',
    1,
    'component',
    'initial',
  ])
  const prefix = component('discard', 0)
  fail(
    run.edit(despawn('Music'), spawn(entity('Music', prefix, opposite)), detach('Music', 'discard')),
    'signal.unpublished',
    ['changes', 1, 'entity', 'components', 1, 'port'],
  )
  fail(run.edit(missing, detach('Rock', 'gravity'), attach('Rock', legacy)), 'signal.unpublished', [
    'changes',
    3,
    'component',
    'port',
  ])
  fail(run.edit(despawn('Music'), spawn(opposite)), 'signal.unpublished', [
    'changes',
    1,
    'entity',
    'components',
    0,
    'port',
  ])
  assert.deepEqual(run.snapshot(), checkpoint)
  run.advanceTo(1)
  control.advanceTo(1)
  assert.ok(Math.abs(run.read(ref('Rock', 'height')) - 94.5) < 1e-9)
  assert.deepEqual(run.snapshot(), control.snapshot())
  run.send('amplitudeSample', { level: 0.25 }, 'Music')
  run.advanceTo(1.1)
  assert.deepEqual(watching, [6.5])
  stop()
  control.dispose()
  run.dispose()
})

test('A compatible implementation can be swapped. Removing consumers releases their contracts without leaving hidden dependencies', () => {
  const run = plan.game.create()
  const replacement = expose(entity('Music', derive('amplitude', 0.25)), meter.amplitude)
  assert.ok(run.edit(despawn('Music'), spawn(replacement)).ok)
  run.advanceTo(0.5)
  assert.equal(run.read(target), 6.5)
  const next = compileGame(JSON.parse(JSON.stringify(run.ir))).restore(
    JSON.parse(JSON.stringify(run.snapshot())),
  )
  assert.equal(next.edit(missing).ok, false)
  assert.ok(next.edit(despawn('Link'), missing).ok)
  assert.equal(next.read(target), 1)
  next.dispose()
  run.dispose()
})

test('Explicit requirements are ordinary rule data, checked without the signal compiler or source registry', () => {
  const now = signal(ref('Music', 'amplitude'), normalized(), ac)
  const testRule = rule(
    'record',
    when(event('record'), set(target, add(2, multiply(18, ref('Music', 'amplitude'))))),
  )
  const checked = requiresPorts(testRule, now, body.gravity)
  assert.deepEqual(requiresPortsResult(ok(testRule), ok(now), body.gravity), ok(checked))
  const failure = err(issue('instrument.missing', { phase: 'validation' }))
  assert.deepEqual(requiresPortsResult(testRule, failure), failure)
  fail(requiresPortsResult(testRule, pressure), 'signal.transformed', ['ports', 0, 'steps'])
  fail(
    requiresPortsResult(checked, signal(ref('Music', 'amplitude'), normalized(), 'other')),
    'signal.clock',
    ['ports', 2, 'clock'],
  )
  assert.deepEqual(requiresPorts(requiresPorts(testRule, now), body.gravity), checked)
  assert.deepEqual(requiresPorts(checked, now), checked)
  const data = game(meter.entity, body.entity, entity('Gadget', checked))
  const run = compileGame(data).create()
  run.send('amplitudeSample', { level: 0.5 }, 'Music')
  run.send('record')
  assert.equal(run.read(target), 11)
  run.dispose()
  const edited = structuredClone(data)
  delete edited.entities[1].components[2].port
  fail(compileGameResult(edited), 'signal.unpublished', ['entities', 1, 'components', 2, 'port'])
  const extra = requiresPorts(testRule, inlet(ref('Rock', 'height'), range('m', 0, 100), pc))
  fail(compileGameResult(game(meter.entity, body.entity, entity('Gadget', extra))), 'signal.unused', [
    'entities',
    2,
    'rules',
    0,
    'ports',
    0,
    'ref',
  ])
  const plain = game(entity('X', component('n', 1)), entity('Y', component('n', 0)))
  const on = bind(inlet(ref('Y', 'n'), normalized(), pc), signal(ref('X', 'n'), normalized(), pc))
  assert.equal(compileSignals(signals('Link', plain, on)).game.ir.entities[0].rules[0].ports, undefined)
})
