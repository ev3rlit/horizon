import test from 'node:test'
import assert from 'node:assert/strict'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  add,
  checkConnection,
  compareGames,
  compileGame,
  component,
  connectionSchema,
  derive,
  emit,
  entity,
  event,
  frequency,
  game,
  increment,
  matching,
  normalizeGame,
  ref,
  system,
  when,
  type Result,
  type PortContract,
} from '../packages/engine/src/composition'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  compileSignalsResult,
  inlet,
  remap,
  signal,
  signals,
} from '../packages/engine/src/signals'
import { accelerationRange, normalized, range } from '../packages/engine/src/units'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(r: Result<unknown>) {
  if (r.ok) assert.fail('expected a rejected contract')
  return r.error
}

const physics = cadence('simulation', frequency(4))
const pressure: PortContract = {
  direction: 'output',
  range: range(0.2, 0.8),
  space: 'scalar',
  clock: physics,
}
const meter: PortContract = { direction: 'input', range: normalized(), space: 'scalar', clock: physics }

test('Standalone contracts accept a narrower range and require every boundary crossing to be explicit', () => {
  const edge = { source: pressure, target: meter }
  const checked = value(checkConnection(edge))
  assert.deepEqual(checked, edge)
  assert.ok(Object.isFrozen(checked.source.range))
  assert.ok(!Object.isFrozen(edge.source.range))
  assert.deepEqual(connectionSchema.parse(JSON.parse(JSON.stringify(checked))), checked)
  assert.equal(
    failure(checkConnection({ ...edge, source: { ...pressure, direction: 'input' } })).code,
    'signal.direction',
  )
  assert.equal(
    failure(checkConnection({ ...edge, target: { ...meter, direction: 'output' } })).code,
    'signal.direction',
  )
  assert.equal(
    failure(checkConnection({ ...edge, source: { ...pressure, range: range(0, 2) } })).code,
    'unit.normalized',
  )
  assert.equal(
    failure(checkConnection({ ...edge, source: { ...pressure, clock: 'sample' } })).code,
    'signal.clock',
  )
  assert.equal(
    failure(checkConnection({ ...edge, source: { ...pressure, space: 2 } })).code,
    'schema.invalid',
  )
  assert.equal(
    failure(checkConnection({ ...edge, target: { ...meter, range: range(0, 0.5) } })).code,
    'signal.range',
  )
  for (const [key, expected] of [
    ['space', 'screen'],
    ['clock', cadence('render', frequency(10))],
  ] as const) {
    const error = failure(checkConnection({ ...edge, target: { ...meter, [key]: expected } }))
    assert.equal(error.code, 'signal.' + key)
    assert.deepEqual(error.path, ['target', key])
    assert.deepEqual(error.context, { expected, actual: pressure[key] })
  }
  const unit = failure(
    checkConnection({ ...edge, target: { ...meter, range: accelerationRange(0, 1) } }),
  )
  assert.deepEqual(unit.path, ['target', 'range', 'unit'])
  assert.deepEqual(unit.context, { expected: 'm/s2', actual: 'normalized' })
})

function model(explicit: boolean) {
  const level = explicit ? ref('Valve', 'level') : ref('level')
  return game(
    entity(
      'Valve',
      component('level', explicit ? 0 : -0),
      derive('alarm', add(level, 1)),
      when(
        event('start'),
        increment(explicit ? ref('Valve', 'level') : ref('level'), 1),
        emit('first', level),
        emit('last', level),
      ),
    ),
    system('Stats', matching('level'), when(event('sample'), emit('value', ref('level')))),
  )
}

test('Normalization resolves only concrete locals, retains source paths and preserves observable order', () => {
  const plain = compileGame(model(false))
  const explicit = model(true)
  explicit.queries = []
  explicit.entities[0].omit = []
  explicit.entities[0].relations = []
  explicit.systems[0].allowEmpty = false
  const expected = normalizeGame(plain)
  assert.deepEqual(expected, normalizeGame(compileGame(explicit)))
  assert.deepEqual(expected, normalizeGame(compileGame(expected)))
  assert.equal(Object.isFrozen(expected.entities[0].rules[0].effects), true)
  assert.equal(Object.isFrozen(explicit.entities[0].rules[0].effects), false)
  assert.equal(
    Object.is(
      expected.entities[0].components[0].kind === 'component' &&
        expected.entities[0].components[0].initial,
      0,
    ),
    true,
  )
  assert.equal(JSON.stringify(plain.ir).includes('"entity":"Valve"'), false)
  assert.deepEqual(expected.systems[0], plain.ir.systems[0])
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(explicit))
    const doc = declarationSource(text, format)
    const loaded = compileGame(value(doc.read()))
    assert.deepEqual(compareGames(plain, loaded), { equal: true })
    assert.deepEqual(loaded.create().send('start'), plain.create().send('start'))
    const swapped = structuredClone(loaded.ir)
    const effects = swapped.entities[0].rules[0].effects
    ;[effects[1], effects[2]] = [effects[2], effects[1]]
    const diff = compareGames(loaded, compileGame(swapped))
    assert.ok(!diff.equal)
    assert.deepEqual(diff.path, ['entities', 0, 'rules', 0, 'effects', 1, 'name'])
    const span = value(doc.span(diff.path))
    assert.equal(text.slice(span.start.offset, span.end.offset).replaceAll('"', ''), 'first')
  }
})

test('Equivalent signal inputs lower to one game, but missing conversion or sampling points into the authored link', () => {
  const base = game(entity('Radar', component('power', 0.5)), entity('Valve', component('force', 2)))
  const input = signal(ref('Radar', 'power'), normalized(), 'sensor')
  const output = inlet(ref('Valve', 'force'), accelerationRange(2, 20), physics)
  const network = signals(
    'Instrument',
    base,
    bind(output, remap(atTick(physics, input), normalized(), output.range)),
  )
  const plan = compileSignals(network)
  for (const format of ['json', 'yaml'] as const) {
    const read = (data: unknown) => declarationSource(value(declarationWriter(format)(data)), format)
    const loaded = compileSignals(value(read(network).read()))
    assert.deepEqual(compareGames(plan.game, loaded.game), { equal: true })
    const sim = loaded.game.create()
    sim.advanceTo(0.25)
    assert.equal(sim.read(ref('Valve', 'force')), 11)
    sim.dispose()
    for (const [remove, code, tail] of [
      [0, 'signal.clock', ['clock']],
      [1, 'unit.mismatch', ['range', 'unit']],
    ] as const) {
      const invalid = structuredClone(network)
      invalid.bindings[0].signal.steps.splice(remove, 1)
      const doc = read(invalid)
      const error = failure(compileSignalsResult(value(doc.read())))
      assert.equal(error.code, code)
      assert.deepEqual(error.path, ['bindings', 0, 'target', ...tail])
      assert.ok(error.context.expected && error.context.actual)
      assert.deepEqual(value(doc.span(error.path)).source, error.path)
    }
  }
})
