import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  bounds,
  compileGame,
  compileGameResult,
  mapRange,
  component,
  cue,
  derive,
  emit,
  entity,
  event,
  field,
  frequency,
  game,
  gameResult,
  numberInput,
  payload,
  ref,
  restoreGame,
  seconds,
  set,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  quantity,
  normalized,
  range,
  accelerationRange,
  measureResult,
  convert as convertMeasure,
} from '../packages/engine/src/units'
import {
  signal,
  inlet,
  cadence,
  atTick,
  remap,
  convert,
  reframe,
  bind,
  signals,
  signalsResult,
  compileSignals,
  compileSignalsResult,
  signalsSchema,
  type Signal,
  type Normalized,
  type Acceleration,
} from '../packages/engine/src/signals'

function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
function problem(input: Result<unknown>, code: string, path?: (string | number)[]) {
  if (input.ok) assert.fail('expected ' + code)
  assert.equal(input.error.code, code, JSON.stringify(input.error))
  if (path) assert.deepEqual(input.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(input.error)), input.error)
  return input.error
}

const physics = cadence('physics', frequency(4))
const sound = ref('Band', 'level'),
  stress = ref('Pilot', 'stress'),
  gravity = ref('Drop', 'gravity')
const strength = field('level', numberInput(0, 1))
const base = game(
  entity(
    'Band',
    component('level', 0, bounds(0, 1)),
    when(event('beat', strength), set('level', payload(strength))),
  ),
  entity('Pilot', component('stress', 0), when(event('alarm'), set('stress', payload()))),
  entity(
    'Drop',
    component('gravity', 2, bounds(0, 20)),
    when(physics.trigger, emit('gravity', ref('gravity'))),
  ),
)
const audioAmplitude = () => signal(sound, normalized(), 'audio')
const playerTension = () => signal(stress, normalized(), 'behavior')
const gravityMagnitude = () => inlet(gravity, accelerationRange(0, 20), physics)
const atPhysicsTick = (x: Signal<Normalized>) => atTick(physics, x)
const gravityFrom = (x: Signal<Normalized>) =>
  remap(atPhysicsTick(x), range(0, 1), accelerationRange(2, 20))
const score = signals('Link', base, bind(gravityMagnitude(), gravityFrom(audioAmplitude())))
test('A typed link can reuse the same physical inlet with either input. Exported games still execute without the signal compiler', () => {
  const typed: Signal<Acceleration> = gravityFrom(playerTension())
  assert.ok(typed)
  for (const data of [score, JSON.parse(JSON.stringify(score)), parse(stringify(score))]) {
    assert.deepEqual(signalsSchema.parse(data), score)
    const built = compileSignals(data)
    assert.ok(Object.isFrozen(built.ir.bindings[0].signal.steps))
    const link = built.game.graph.rules.find((rule) => rule.id === 'Link#physics')!
    assert.deepEqual(link.reads, ['Band.level'])
    assert.deepEqual(link.writes, ['Drop.gravity'])
    assert.ok(
      value(built.game.failurePaths('Link#physics')).rules[0].unhandled.some(
        (row) => row.code === 'signal.outOfRange',
      ),
    )
    assert.equal(built.links[0].rule, 'Link#physics')
    assert.deepEqual(built.links[0].output, accelerationRange(2, 20))
    for (const plan of [built.game, compileGame(JSON.parse(JSON.stringify(built.game.ir)))]) {
      const trace: number[] = []
      const run = plan.create({
        inputs: [
          cue(seconds(0), 'beat', { level: 0.25 }),
          cue(seconds(0.25), 'beat', { level: 0.5 }),
          cue(seconds(0.74), 'beat', { level: 1 }),
          cue(seconds(0.8), 'beat', { level: 0 }),
        ],
        onEmit: (row) => trace.push(row.value),
      })
      run.advanceTo(0.249999)
      assert.equal(run.read(gravity), 2)
      run.advanceTo(0.5)
      const saved = run.snapshot()
      assert.equal(run.read(gravity), 11)
      run.advanceTo(1)
      assert.deepEqual(trace, [6.5, 11, 20, 2])
      const again = restoreGame(JSON.parse(JSON.stringify(saved)))
      again.advanceTo(1)
      assert.deepEqual(run.snapshot(), again.snapshot())
    }
  }
  const other = signals('Link', base, bind(gravityMagnitude(), gravityFrom(playerTension())))
  const run = compileSignals(other).game.create()
  run.send('alarm', 0.75)
  run.advanceTo(0.25)
  assert.equal(run.read(gravity), 15.5)
  if (false) {
    // @ts-expect-error A local reference has no unambiguous owner across domains.
    signal(ref('level'), normalized(), 'audio')
    // @ts-expect-error Raw clock input has not been sampled.
    bind(gravityMagnitude(), remap(audioAmplitude(), normalized(), accelerationRange(2, 20)))
    // @ts-expect-error Units do not agree without an explicit conversion.
    bind(gravityMagnitude(), atTick(physics, audioAmplitude()))
    bind(
      gravityMagnitude(),
      // @ts-expect-error This name denotes a different cadence.
      remap(
        atTick(cadence('ui', frequency(4)), audioAmplitude()),
        normalized(),
        accelerationRange(2, 20),
      ),
    )
    // @ts-expect-error Wrong input unit.
    remap(audioAmplitude(), accelerationRange(2, 20), normalized())
    bind(
      inlet(ref('HUD', 'depth'), range('m', 0, 8), physics, 'down'),
      // @ts-expect-error The coordinate frame still differs.
      signal(ref('A', 'y'), range('m', 0, 8), physics, 'up'),
    )
    // @ts-expect-error Offset must be in metres.
    reframe(signal(ref('A', 'y'), range('m', 0, 8), physics, 'up'), 'up', 'down', quantity('cm', 8), -1)
    // @ts-expect-error Speed is not a length.
    convert(signal(ref('A', 'y'), range('m', 0, 8), physics), 'm/s')
  }
})
test('Space, scale and time each require their own transformation. The final range accounts for the actually reachable input', () => {
  const height = ref('Boat', 'height'),
    depth = ref('Sounder', 'depth')
  const deck = game(entity('Boat', component('height', 200)), entity('Sounder', component('depth', 0)))
  const reading = signal(height, range('cm', 0, 500), 'sensor', 'up')
  const ocean = reframe(convert(atTick(physics, reading), 'm'), 'up', 'down', quantity('m', 5), -1)
  const sonar = bind(inlet(depth, range('m', 0, 5), physics, 'down'), ocean)
  const built = compileSignals(signals('Link', deck, sonar))
  const run = built.game.create()
  run.advanceTo(0.25)
  assert.equal(run.read(depth), 3)
  assert.deepEqual(built.links[0].output, range('m', 0, 5))
  const narrow = signal(sound, range(0.25, 0.75), 'sensor')
  const narrowBand = bind(inlet(gravity, accelerationRange(6.5, 15.5), physics), gravityFrom(narrow))
  assert.deepEqual(
    compileSignals(signals('Link', base, narrowBand)).links[0].output,
    accelerationRange(6.5, 15.5),
  )
})
test('A group reads pre-tick values. One invalid input rejects every write, and future ticks recover', () => {
  const other = ref('Display', 'level')
  const input = game(base, entity('Display', component('level', 0)))
  const toDisplay = bind(inlet(other, normalized(), physics), atTick(physics, playerTension()))
  const one = signals('Link', input, score.bindings)
  const pair = signals(one, toDisplay)
  const built = compileSignals(pair)
  const run = built.game.create()
  const observed: number[] = []
  run.subscribe(gravity, (v) => observed.push(v))
  run.send('beat', { level: 1 })
  run.send('alarm', 2)
  const failure = problem(run.tryAdvanceTo(0.25), 'signal.outOfRange')
  assert.equal(failure.kind, 'rejection')
  assert.deepEqual(built.sourcePath(failure.path), ['bindings', 1, 'signal', 'source'])
  assert.deepEqual(observed, [])
  assert.equal(run.read(gravity), 2)
  assert.equal(run.read(other), 0)
  run.send('alarm', 0.25)
  run.advanceTo(0.5)
  assert.equal(run.read(other), 0.25)
  assert.deepEqual(observed, [20])
  const a = ref('A', 'level'),
    b = ref('B', 'level')
  const swap = signals(
    'Swap',
    game(entity('A', component('level', 0.25)), entity('B', component('level', 0.75))),
    bind(inlet(a, normalized(), physics), signal(b, normalized(), physics)),
    bind(inlet(b, normalized(), physics), signal(a, normalized(), physics)),
  )
  const swapped = compileSignals(swap).game.create()
  swapped.advanceTo(0.25)
  assert.deepEqual([swapped.read(a), swapped.read(b)], [0.75, 0.25])
})
test('The compiler diagnoses external files at the original binding, step, target or game field', () => {
  function invalid(edit: (copy: any) => void, code: string, ...path: (number | string)[]) {
    const obj = JSON.parse(JSON.stringify(score))
    edit(obj)
    problem(compileSignalsResult(obj), code, path)
  }
  const link = ['bindings', 0],
    route = [...link, 'signal', 'steps']
  invalid((x) => x.bindings[0].signal.steps.shift(), 'signal.clock', ...link, 'target', 'clock')
  invalid(
    (x) => (x.bindings[0].signal.steps[0].clock.id = 'ui'),
    'signal.clock',
    ...link,
    'target',
    'clock',
  )
  invalid(
    (x) => (x.bindings[0].signal.steps[0].clock.trigger.count = 10),
    'signal.clock',
    ...link,
    'target',
    'clock',
  )
  invalid(
    (x) => x.bindings[0].signal.steps.push(x.bindings[0].signal.steps[0]),
    'signal.resample',
    ...route,
    2,
  )
  invalid(
    (x) => (x.bindings[0].signal.steps[1].from.unit = 'm'),
    'unit.mismatch',
    ...route,
    1,
    'from',
    'unit',
  )
  invalid((x) => (x.bindings[0].signal.steps[1].from.max = 0.9), 'signal.range', ...route, 1, 'from')
  invalid((x) => (x.bindings[0].signal.steps[1].to.max = 21), 'signal.range', ...link, 'target', 'range')
  invalid((x) => (x.bindings[0].target.space = 'local'), 'signal.space', ...link, 'target', 'space')
  invalid(
    (x) => (x.bindings[0].target.range.unit = 'm'),
    'unit.mismatch',
    ...link,
    'target',
    'range',
    'unit',
  )
  invalid((x) => (x.bindings[0].target.range.max = 200), 'signal.bounds', ...link, 'target', 'range')
  invalid(
    (x) => (x.bindings[0].target.ref.entity = 'Gone'),
    'signal.reference',
    ...link,
    'target',
    'ref',
  )
  invalid(
    (x) => delete x.bindings[0].signal.source.ref.entity,
    'schema.invalid',
    ...link,
    'signal',
    'source',
    'ref',
    'entity',
  )
  invalid((x) => x.bindings.push(x.bindings[0]), 'signal.writer', 'bindings', 1, 'target', 'ref')
  invalid(
    (x) => (x.game.entities[2].components[0] = derive('gravity', 3)),
    'signal.readOnly',
    ...link,
    'target',
    'ref',
  )
  invalid(
    (x) => (x.game.entities[0].rules[0].effects[0].target.component = 'gone'),
    'composition.invalid',
    'game',
    'entities',
    0,
    'rules',
    0,
    'effects',
    0,
    'target',
    'component',
  )
  invalid((x) => (x.id = 'Band'), 'signal.duplicate', 'id')
  const getter = Object.defineProperty({ ...score }, 'bindings', {
    get() {
      throw Error('must not run')
    },
  })
  problem(compileSignalsResult(getter), 'declaration.value', ['bindings'])
})
test('Result assembly propagates a rejected base game and a grouped declaration preserves the binding order', () => {
  const invalid = gameResult(entity('bad name'))
  assert.equal(invalid.ok, false)
  assert.deepEqual(signalsResult('Wire', invalid, score.bindings), invalid)
  assert.deepEqual(value(signalsResult('Link', gameResult(base), score.bindings)), score)
})

test('Seven input updates a second feed a 60 Hz controller before the same-tick consumer across arbitrary advances', () => {
  const sample = cadence('physics', frequency(60))
  const delayed = ref('Drop', 'field')
  const control = remap(atTick(sample, audioAmplitude()), normalized(), accelerationRange(2, 20))
  const world = game(
    base.entities[0],
    entity('Drop', component('field', 0), when(sample.trigger, emit('weight', ref('field')))),
  )
  const plan = compileSignals(
    signals('Wire', world, bind(inlet(delayed, accelerationRange(2, 20), sample), control)),
  )
  const inputs = Array.from({ length: 141 }, (_, i) =>
    cue(seconds(Math.round((i * 1e6) / 7) / 1e6), 'beat', { level: (i % 9) / 8 }),
  )
  const frames: number[] = []
  const run = plan.game.create({ inputs, onEmit: ({ value }) => frames.push(value) })
  for (const time of [0.0003, 0.998, 1, 1.001, 1.5, 3.62, 12.31, 17.0001, 20]) run.advanceTo(time)
  assert.equal(frames.length, 1200)
  for (let i = 0; i < frames.length; i++) {
    // At a shared integer second the timer reads the last strictly earlier cue.
    const index = Math.floor(((i + 1) * 7 - 1) / 60)
    assert.equal(frames[i], 2 + (18 * (index % 9)) / 8)
  }
})
test('Diagnostic projection preserves replay paths while locating the offending declaration in each format', () => {
  const data = signals(
    'Wire',
    game(entity('Input', component('level', 2)), entity('Box', component('field', 0))),
    bind(
      inlet(ref('Box', 'field'), normalized(), physics),
      signal(ref('Input', 'level'), normalized(), physics),
    ),
  )
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(data))
    const source = declarationSource(text, format)
    const plan = compileSignals(value(source.read()))
    const problemAtTick = problem(plan.game.create().tryAdvanceTo(0.25), 'signal.outOfRange')
    const errors = [problemAtTick, problemAtTick]
    const [plain, second] = errors.map(source.diagnose)
    assert.deepEqual(plain, second)
    const projected = errors.map(source.diagnoseWith(plan.sourcePath))
    assert.deepEqual(projected[0], projected[1])
    const [location] = projected[0]
    assert.deepEqual(location.path, ['entities', 0, 'rules', 0, 'effects', 0])
    assert.deepEqual(location.source, ['bindings', 0, 'signal', 'source'])
    assert.equal(location.match, 'generated')
    assert.match(text.slice(location.start.offset, location.end.offset), /Input/)
  }
})
test('The exported ECS operation checks its options and input even when authored independently', () => {
  const mapping = mapRange(payload(), bounds(-2, 3), bounds(-0.1, 0.2))
  const wrap = (transfer: typeof mapping) =>
    game(entity('K', component('state', 0), when(event('dial'), set('state', transfer))))
  const built = compileGame(wrap(mapping))
  const run = built.create()
  run.send('dial', 3)
  assert.equal(run.read(ref('K', 'state')), 0.2)
  const out = problem(run.trySend('dial', 4), 'math.outOfRange')
  assert.deepEqual(out.cause?.context, { value: 4, min: -2, max: 3 })
  assert.equal(run.read(ref('K', 'state')), 0.2)
  problem(compileGameResult(wrap(mapRange(0, bounds(3, 3), bounds(0, 1)))), 'operation.options')
  problem(
    compileGameResult(wrap(mapRange(0, bounds(0, 1), bounds(-Number.MAX_VALUE, Number.MAX_VALUE)))),
    'operation.options',
  )
})

test('Conflicting definitions of a source clock, a shared component or a target group are never inferred silently', () => {
  const sample = cadence('readout', frequency(10))
  const scale = range('m', 0, 1)
  const a = ref('One', 'position'),
    b = ref('Two', 'position'),
    x = ref('One', 'seen'),
    y = ref('Two', 'seen')
  const body = (name: string) => entity(name, component('position', 0.5), component('seen', 0))
  const source = game(body('One'), body('Two'))
  const wire = bind(inlet(x, scale, physics), atTick(physics, signal(a, scale, sample)))
  const other = cadence('readout', frequency(20))
  const changed = bind(inlet(y, scale, physics), atTick(physics, signal(b, scale, other)))
  problem(compileSignalsResult(signals('Wire', source, wire, changed)), 'signal.clock', [
    'bindings',
    1,
    'signal',
    'source',
    'clock',
  ])
  const conflict = bind(inlet(y, scale, physics), atTick(physics, signal(a, range('m', 0, 0.9), sample)))
  problem(compileSignalsResult(signals('Wire', source, wire, conflict)), 'signal.contract', [
    'bindings',
    1,
    'signal',
    'source',
    'range',
  ])
  const late = cadence('physics', frequency(5))
  const duplicate = bind(inlet(y, scale, late), atTick(late, signal(b, scale, sample)))
  problem(compileSignalsResult(signals('Wire', source, wire, duplicate)), 'signal.clock', [
    'bindings',
    1,
    'target',
    'clock',
  ])
})
test('Two separate cadences communicate through an explicit held intermediate. Independent game timers follow both', () => {
  const meter = ref('State', 'meter'),
    screen = ref('State', 'screen')
  const state = entity(
    'State',
    component('meter', 0),
    component('screen', 0),
    when(physics.trigger, emit('value', screen)),
  )
  const slow = cadence('slow', frequency(2))
  const doc = signals(
    'Wire',
    game(base.entities[1], state),
    bind(inlet(meter, normalized(), slow), atTick(slow, playerTension())),
    bind(inlet(screen, normalized(), physics), atTick(physics, signal(meter, normalized(), slow))),
  )
  const frames: number[] = []
  const plan = compileSignals(doc)
  const run = plan.game.create({
    onEmit: (row) => frames.push(row.value),
    inputs: [cue(seconds(0.1), 'alarm', 0.5), cue(seconds(0.6), 'alarm', 1)],
  })
  run.advanceTo(1)
  assert.deepEqual(frames, [0, 0.5, 0.5, 1])
  assert.deepEqual(
    plan.links.map((link) => link.rule),
    ['Wire#slow', 'Wire#physics'],
  )
})
test('Capacity bounds a single atomic tick, separately from the total number of clocks', () => {
  const target = (i: number) => ref('Frame', 'c' + i)
  const columns = Array.from({ length: 33 }, (_, i) => component('c' + i, 0))
  const source = game(base.entities[1], entity('Frame', columns))
  const wires = columns.map((_, i) =>
    bind(inlet(target(i), normalized(), physics), atTick(physics, playerTension())),
  )
  const full = signals('FrameLink', source, wires.slice(0, 32))
  const run = compileSignals(full).game.create()
  run.send('alarm', 0.875)
  run.advanceTo(0.25)
  assert.deepEqual(
    columns.slice(0, 32).map((_, i) => run.read(target(i))),
    Array(32).fill(0.875),
  )
  problem(compileSignalsResult(signals(full, wires[32])), 'signal.capacity', ['bindings', 32, 'target'])
})

test('Temperature conversion applies the same offset to reachable bounds and replayed ECS readings', () => {
  const raw = ref('Weather', 'outside')
  const shown = ref('Station', 'value')
  const world = game(
    entity('Weather', component('outside', -273.15), when(event('reading'), set('outside', payload()))),
    entity('Station', component('value', 0)),
  )
  const air = signal(raw, range('degC', -273.15, 100), physics)
  const station = inlet(shown, range('K', 0, 373.15), physics)
  const link = signals('WeatherLink', world, bind(station, convert(air, 'K')))
  const plan = compileSignals(parse(stringify(link)))
  assert.deepEqual(plan.links[0].output, station.range)
  for (const game of [plan.game, compileGame(JSON.parse(JSON.stringify(plan.game.ir)))]) {
    const run = game.create({
      inputs: [cue(seconds(0.5), 'reading', 0), cue(seconds(0.75), 'reading', 100)],
    })
    // Same-tick recordings arrive after the controller, ready for its next tick.
    for (const [time, celsius, kelvins] of [
      [0.25, -273.15, 0],
      [0.5, 0, 0],
      [0.75, 100, 273.15],
      [1, 100, 373.15],
    ]) {
      run.advanceTo(time)
      assert.equal(run.read(raw), celsius)
      assert.equal(run.read(shown), kelvins)
    }
  }
  const invalid = structuredClone(link)
  invalid.bindings[0].signal.source.range.min = -274
  problem(compileSignalsResult(invalid), 'unit.absoluteZero', [
    'bindings',
    0,
    'signal',
    'source',
    'range',
    'min',
  ])
  const frame = structuredClone(link)
  frame.bindings[0].signal.steps.unshift({
    kind: 'reframe',
    from: 'scalar',
    to: 'scalar',
    direction: 1,
    offset: quantity('degC', 1),
  })
  problem(compileSignalsResult(frame), 'unit.operation', ['bindings', 0, 'signal', 'steps', 0])
  if (false) {
    // @ts-expect-error Absolute temperature uses a unit conversion, not a coordinate translation.
    reframe(air, 'scalar', 'room', quantity('degC', 1))
  }
})

test('A converted speed range exactly fits the receiving limit, including the edge itself', () => {
  const a = ref('Speedometer', 'travel'),
    b = ref('Animator', 'pace')
  const doc = signals(
    'Combine',
    game(entity('Speedometer', component('travel', 10.8)), entity('Animator', component('pace', 0))),
    bind(
      inlet(b, range('m/s', 0, 3), physics),
      convert(signal(a, range('km/h', 0, 10.8), physics), 'm/s'),
    ),
  )
  const plan = value(compileSignalsResult(doc))
  assert.deepEqual(plan.links[0].output, range('m/s', 0, 3))
  const run = compileGame(JSON.parse(JSON.stringify(plan.game.ir))).create()
  run.advanceTo(0.25)
  assert.equal(run.read(b), 3)
  run.dispose()
  const past = structuredClone(doc)
  past.bindings[0].signal.source.range.max = 10.800000000000002
  problem(compileSignalsResult(past), 'signal.range', ['bindings', 0, 'target', 'range'])
})

test('Converted endpoint contracts use precisely the same operations as standalone quantities and live readings', () => {
  const from = ref('Span', 'source'),
    to = ref('Span', 'reading')
  for (const [unit, target] of [
    ['km/h', 'm/s'],
    ['m/s', 'km/h'],
    ['m', 'km'],
    ['cm', 'm'],
    ['cm', 'km'],
    ['g', 'kg'],
    ['ms', 's'],
    ['deg', 'rad'],
    ['rad', 'deg'],
    ['degC', 'K'],
    ['K', 'degC'],
  ] as const) {
    const raw = signal(from, range(unit, 0, 10.8), physics)
    const at = (n: number) => value(measureResult(convertMeasure(quantity(unit, n), target))).value
    const contract = range(target, at(0), at(10.8))
    const source = game(
      entity(
        'Span',
        component('source', 0),
        component('reading', 0),
        when(event('select'), set('source', payload())),
      ),
    )
    const plan = compileSignals(
      signals('Sample', source, bind(inlet(to, contract, physics), convert(raw, target))),
    )
    assert.deepEqual(plan.links[0].output, contract)
    const run = compileGame(JSON.parse(JSON.stringify(plan.game.ir))).create()
    for (const [i, n] of [0, Number.MIN_VALUE, 0.1, 0.71, 1, 3.6, Math.PI, 10.8].entries()) {
      run.send('select', n)
      run.advanceTo((i + 1) / 4)
      assert.equal(run.read(to), at(n), unit + ' to ' + target)
    }
    run.dispose()
  }
})
