import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify, parse } from 'yaml'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  compileGame,
  compileGameResult,
  component,
  cue,
  emit,
  entity,
  event,
  field,
  frequency,
  game,
  numberInput,
  payload,
  ref,
  restoreGame,
  seconds,
  set,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { axis, lattice, scalarField, space } from '../packages/engine/src/field'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  compileSignalsResult,
  convert,
  expose,
  inlet,
  lookup,
  reframe,
  remap,
  signal,
  signals,
  type Signal,
} from '../packages/engine/src/signals'
import { languageTools } from '../packages/engine/src/language'
import { quantity, range, normalized } from '../packages/engine/src/units'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function problem(result: Result<unknown>, code: string, path?: (string | number)[]) {
  if (result.ok) assert.fail(code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  if (path) assert.deepEqual(result.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), result.error)
  return result.error
}
const ridge = space('Ridge', 'm')
const stations = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const air = scalarField(stations, 'degC', [-10, -5, 0, -2, 3, 8])
const ground = scalarField(stations, 'm', [100, 120, 140, 140, 160, 180])
const sample = cadence('sample', frequency(4))
const xRef = ref('Probe', 'east'),
  zRef = ref('Probe', 'south'),
  display = ref('Gauge', 'air'),
  altitude = ref('Gauge', 'height')
const X = field('x', numberInput(-100, 100)),
  Z = field('z', numberInput(-100, 100))
const probe = entity(
  'Probe',
  component('east', 5),
  component('south', 2),
  when(event('move', X, Z), set('east', payload(X)), set('south', payload(Z))),
)
const gauge = entity(
  'Gauge',
  component('air', 273.15),
  component('height', 100),
  when(sample.trigger, emit('temperature', ref('air'))),
)
const east = signal(xRef, range('m', -10, 10), 'gps', ridge.id)
const south = signal(zRef, range('m', 0, 4), 'gps', ridge.id)
const screen = inlet(display, range('K', 260, 290), sample)
const meter = inlet(altitude, range('m', 100, 180), sample)
const reading = lookup(air, east, south)
const temperature = bind(screen, convert(atTick(sample, reading), 'K'))
const land = bind(meter, atTick(sample, lookup(ground, east, south)))
const bare = game(probe, gauge)
const published = game(expose(probe, east, south), expose(gauge, screen, meter))
const route = signals('Survey', published, temperature, land)

test('A pair of position signals drives height and temperature, preserving the clock, units and both read contracts in exported games', () => {
  const station: Signal<'degC', 'gps'> = reading
  assert.ok(station)
  for (const data of [route, JSON.parse(JSON.stringify(route)), parse(stringify(route))]) {
    const built = compileSignals(data)
    assert.deepEqual(built.links[0].sources, ['Probe.east', 'Probe.south'])
    assert.equal(built.links[0].source, 'Probe.east')
    assert.deepEqual(built.links[1].output, range('m', 100, 180))
    assert.deepEqual(built.links[0].output, range('K', 263.15, 281.15))
    const rule = built.game.graph.rules.find((r) => r.id === 'Survey#sample')!
    assert.deepEqual(rule.reads, ['Probe.east', 'Probe.south'])
    assert.deepEqual(rule.writes, ['Gauge.air', 'Gauge.height'])
    const ir = built.game.ir
    assert.deepEqual(
      ir.entities[0].rules[0].ports?.map((p) => p.ref),
      [xRef, zRef, display, altitude],
    )
    const gameCopy = structuredClone(ir)
    gameCopy.entities[1].components[1].port!.space = 'Port'
    problem(compileGameResult(gameCopy), 'signal.space')
    const trace: number[] = []
    const plan = compileGame(JSON.parse(JSON.stringify(ir)))
    const run = plan.create({
      inputs: [cue(seconds(0.5), 'move', { x: -10, z: 0 }), cue(seconds(0.9), 'move', { x: 10, z: 4 })],
      onEmit: (o) => trace.push(o.value),
    })
    run.advanceTo(0.25)
    assert.equal(run.read(display), 274.65)
    assert.equal(run.read(altitude), 150)
    const resumed = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
    run.advanceTo(0.5)
    // A same-tick input runs after the controller and its observers.
    assert.equal(run.read(xRef), -10)
    assert.equal(run.read(altitude), 150)
    run.advanceTo(0.75)
    assert.equal(run.read(altitude), 100)
    run.advanceTo(1)
    resumed.advanceTo(1)
    assert.deepEqual(trace, [274.65, 274.65, 263.15, 281.15])
    assert.equal(run.read(altitude), 180)
    assert.deepEqual(run.snapshot(), resumed.snapshot())
    run.dispose()
    resumed.dispose()
  }
})

test('An invalid secondary input cancels the entire simultaneous tick and points back to the right source', () => {
  const height = remap(
    reframe(atTick(sample, east), 'Ridge', 'scalar', quantity('m', 0)),
    range('m', -10, 10),
    range('m', 100, 180),
  )
  const doc = signals('Survey', bare, bind(meter, height), temperature)
  const plan = compileSignals(doc)
  const run = plan.game.create()
  run.send('move', { x: 10, z: 5 })
  const error = problem(run.tryAdvanceTo(0.25), 'signal.outOfRange')
  assert.deepEqual(plan.sourcePath(error.path), ['bindings', 1, 'signal', 'steps', 0, 'z', 'source'])
  assert.equal(run.read(display), 273.15)
  assert.equal(run.read(altitude), 100)
  run.send('move', { x: 10, z: 3 })
  run.advanceTo(0.5)
  assert.equal(run.read(altitude), 180)
  assert.equal(run.read(display), 279.15)
  const text = value(declarationWriter('yaml')(doc))
  const [location] = declarationSource(text, 'yaml').diagnoseWith(plan.sourcePath)(error)
  assert.match(text.slice(location.start.offset, location.end.offset), /south/)
})

test('Both coordinate branches must agree at lookup. Explicit conversions can be composed before and after it', () => {
  const southFromDeck = signal(zRef, range('cm', 0, 400), 'radar', 'Deck')
  const z = reframe(convert(atTick(sample, southFromDeck), 'm'), 'Deck', 'Ridge', quantity('m', 4), -1)
  const groundAt = lookup(ground, atTick(sample, east), z)
  const reflected = remap(groundAt, range('m', 100, 180), normalized())
  const doc = signals('Survey', bare, bind(meter, remap(reflected, normalized(), range('m', 100, 180))))
  const run = compileSignals(doc).game.create()
  run.send('move', { x: 0, z: 100 })
  run.advanceTo(0.25)
  assert.equal(run.read(altitude), 150)
  if (false) {
    // @ts-expect-error A coordinate in another frame cannot be silently used.
    lookup(air, east, signal(zRef, range('m', 0, 4), 'gps', 'Sea'))
    // @ts-expect-error The site is measured in metres.
    lookup(air, signal(xRef, range('cm', 0, 4), 'gps', 'Ridge'), south)
    // @ts-expect-error The input time bases differ.
    lookup(air, east, atTick(sample, south))
    // @ts-expect-error Reading the field produces a temperature, not a length.
    bind(meter, atTick(sample, reading))
  }
})

test('The compiler locates forged space, range, time, unit, port, site and transform fields in an imported declaration', () => {
  const scene = signals('Survey', bare, temperature)
  const path = ['bindings', 0, 'signal', 'steps', 0]
  const z = [...path, 'z', 'source']
  function invalid(edit: (s: any) => void, code: string, location: (string | number)[]) {
    const doc = JSON.parse(JSON.stringify(scene))
    edit(doc.bindings[0].signal.steps[0])
    problem(compileSignalsResult(doc), code, location)
  }
  invalid((s) => (s.z.source.ref.component = 'depth'), 'signal.reference', [...z, 'ref'])
  invalid((s) => (s.z.source.space = 'Ocean'), 'signal.space', [...z, 'space'])
  invalid((s) => (s.z.source.range.max = 5), 'signal.range', [...z, 'range'])
  invalid((s) => (s.z.source.range.unit = 'cm'), 'unit.mismatch', [...z, 'range', 'unit'])
  invalid((s) => (s.z.source.clock = 'radar'), 'signal.clock', [...z, 'clock'])
  invalid((s) => (s.field.values[1] = -300), 'unit.absoluteZero', [...path, 'field', 'values', 1])
  invalid((s) => s.field.values.pop(), 'field.shape', [...path, 'field', 'values'])
  invalid((s) => s.z.steps.push({ kind: 'convert', to: 'cm' }), 'unit.mismatch', [
    ...path,
    'z',
    'steps',
    0,
    'to',
  ])
  const changed = structuredClone(route)
  changed.game.entities[0].components[1].port!.space = 'Sea'
  problem(compileSignalsResult(changed), 'signal.space', [...z, 'space'])
  const repeated = atTick(sample, lookup(air, atTick(sample, east), atTick(sample, south)))
  problem(
    compileSignalsResult(signals('Survey', bare, bind(screen, convert(repeated, 'K')))),
    'signal.resample',
  )
})

test('Constant and clamped fields admit a single reachable value even after further conversions, but declared ranges stay nonempty', () => {
  const flat = scalarField(stations, 'degC', [7, 7, 7, 7, 7, 7], { edge: 'clamp' })
  const wide = signal(zRef, range('m', -100, 100), 'gps', 'Ridge')
  const input = convert(atTick(sample, lookup(flat, east, wide)), 'K')
  const plan = compileSignals(signals('Survey', bare, bind(screen, input)))
  assert.deepEqual(plan.links[0].output, range('K', 280.15, 280.15))
  const run = plan.game.create()
  run.send('move', { x: 10, z: 100 })
  run.advanceTo(0.25)
  assert.equal(run.read(display), 280.15)
  const bad = signal(zRef, range('m', 0, 0), 'gps', 'Ridge')
  problem(
    compileSignalsResult(
      signals('Survey', bare, bind(screen, convert(atTick(sample, lookup(flat, east, bad)), 'K'))),
    ),
    'unit.range',
  )
})

test('A sampled length can drive the second axis of another lookup, including its diagnostic and editor paths', () => {
  const depth = scalarField(stations, 'm', [0, 1, 2, 2, 3, 4])
  const local = reframe(lookup(depth, east, south), 'scalar', 'Ridge', quantity('m', 0))
  const twice = convert(atTick(sample, lookup(air, east, local)), 'K')
  const doc = signals('Survey', published, bind(screen, twice))
  const plan = compileSignals(doc)
  assert.deepEqual(plan.links[0].sources, ['Probe.east', 'Probe.east', 'Probe.south'])
  const run = plan.game.create()
  run.advanceTo(0.25)
  assert.equal(run.read(display), 275.65)
  const service = languageTools()
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(doc))
    const file = { name: 'survey.' + format, format, text }
    assert.deepEqual(service.diagnostics(file), [])
    const offset = text.lastIndexOf('"south"')
    assert.ok(offset > 0)
    assert.deepEqual(
      value(service.definitions(file, offset + 2)).map((item) => item.path),
      [['game', 'entities', 0, 'components', 1, 'id']],
    )
    assert.deepEqual(
      value(service.complete(file, offset + 1))
        .map((item) => item.label)
        .sort(),
      ['east', 'south'],
    )
    const axisUnit = text.lastIndexOf('"m"')
    assert.ok(value(service.complete(file, axisUnit + 1)).some((item) => item.label === 'cm'))
  }
  run.send('move', { x: 0, z: -1 })
  const error = problem(run.tryAdvanceTo(0.5), 'signal.outOfRange')
  assert.deepEqual(plan.sourcePath(error.path), [
    'bindings',
    0,
    'signal',
    'steps',
    0,
    'z',
    'steps',
    0,
    'z',
    'source',
  ])
  const forged = structuredClone(doc)
  const step = forged.bindings[0].signal.steps[0]
  if (step.kind !== 'lookup') assert.fail()
  step.z = forged.bindings[0].signal
  problem(compileSignalsResult(forged), 'declaration.cycle')
})

test('Clock capacity counts each input check and each write independently', () => {
  const columns = Array.from({ length: 22 }, (_, i) => component('c' + i, 0))
  const base = game(probe, entity('Output', columns))
  const bindings = columns.map((c) =>
    bind(inlet(ref('Output', c.id), range('degC', -10, 10), sample), atTick(sample, reading)),
  )
  const accepted = compileSignals(signals('Survey', base, bindings.slice(0, 21)))
  assert.equal(accepted.game.ir.entities[0].rules[0].effects.length, 63)
  problem(compileSignalsResult(signals('Survey', base, bindings)), 'signal.capacity', [
    'bindings',
    21,
    'target',
  ])
})
