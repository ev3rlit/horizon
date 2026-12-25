import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationReader, declarationWriter } from '../packages/engine/src/authoring'
import { channel, clip, compileClip, keyframe, pingPong, track } from '../packages/engine/src/animation'
import {
  compileGame,
  blend as mix,
  component,
  derive,
  entity,
  event,
  field,
  frequency,
  game,
  gameTime,
  numberInput,
  onError,
  payload,
  recover,
  emit,
  ref,
  restoreGame,
  seconds,
  set,
  when,
  type Result,
  type SourcePath,
  interpolate,
} from '../packages/engine/src/composition'
import { languageTools } from '../packages/engine/src/language'
import {
  atTick,
  blend,
  bind,
  cadence,
  clamp,
  compileSignals,
  compileSignalsResult,
  inlet,
  remap,
  signal,
  signals,
  type Signal,
} from '../packages/engine/src/signals'
import { normalized, quantity, range } from '../packages/engine/src/units'

function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
function problem(input: Result<unknown>, code: string, path?: SourcePath) {
  if (input.ok) assert.fail(code)
  assert.equal(input.error.code, code, JSON.stringify(input.error))
  if (path) assert.deepEqual(input.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(input.error)), input.error)
  return input.error
}

const rig = cadence('pose', frequency(8))
const time = signal(ref('Actor', 'elapsed'), range('s', 0, 100), 'simulation')
const speed = signal(ref('Actor', 'speed'), range('m/s', 0, 15), 'input')
const pace = field('pace', numberInput(0, 25))
const actor = entity(
  'Actor',
  component('speed', 0),
  derive('elapsed', gameTime()),
  when(event('drive', pace), set('speed', payload(pace))),
)
const knee = ref('Figure', 'knee'),
  toe = ref('Figure', 'toe')
const figure = entity('Figure', component('knee', 0), component('toe', 0))
const step = (height: number, degrees: number) =>
  compileClip(
    clip(
      channel(
        'lift',
        pingPong(
          track(
            'm',
            keyframe(seconds(0), quantity('m', 0)),
            keyframe(seconds(0.5), quantity('m', height)),
          ),
        ),
      ),
      channel(
        'bend',
        pingPong(
          track(
            'deg',
            keyframe(seconds(0), quantity('deg', 0)),
            keyframe(seconds(0.5), quantity('deg', degrees)),
          ),
        ),
      ),
    ),
  ).signals(atTick(rig, time))
const walk = step(0.1, 10),
  run = step(0.3, 50)
const transition = range('m/s', 2, 6)
const amount = remap(clamp(atTick(rig, speed), transition), transition, normalized())
const raise: Signal<'m', typeof rig> = blend(walk.lift, run.lift, amount)
const scene = signals(
  'Stride',
  game(actor, figure),
  bind(inlet(toe, range('m', 0, 0.3), rig), raise),
  bind(inlet(knee, range('deg', 0, 50), rig), blend(walk.bend, run.bend, amount)),
)

test('Two independent poses blend by travel speed with a clamped transition. All authored sources appear in the game graph', () => {
  const reader = declarationReader(compileSignals)
  for (const format of ['json', 'yaml'] as const) {
    const printed = value(declarationWriter(format)(scene))
    const plan = reader[format](printed)
    assert.deepEqual(plan.links[0].output, range('m', 0, 0.3))
    assert.deepEqual(plan.links[0].sources, ['Actor.elapsed', 'Actor.elapsed', 'Actor.speed'])
    assert.deepEqual([...plan.game.graph.rules[0].reads].sort(), ['Actor.elapsed', 'Actor.speed'])
    const session = compileGame(plan.game.ir).create()
    let checkpoint: typeof session | undefined
    for (let i = 1; i <= 240; i++) {
      const v = ((i * 1531) % 121) / 8
      const fraction = v <= 2 ? 0 : v >= 6 ? 1 : (v - 2) / 4
      const leg = 1 - Math.abs((i % 8) - 4) / 4
      session.send('drive', { pace: v })
      session.advanceTo(i / 8)
      assert.ok(Math.abs(session.read(toe) - leg * (0.1 + 0.2 * fraction)) < 1e-14)
      assert.ok(Math.abs(session.read(knee) - leg * (10 + 40 * fraction)) < 1e-12)
      if (checkpoint) {
        checkpoint.send('drive', { pace: v })
        checkpoint.advanceTo(i / 8)
      }
      if (i === 107) checkpoint = restoreGame(JSON.parse(JSON.stringify(session.snapshot())))
    }
    assert.deepEqual(checkpoint!.snapshot(), session.snapshot())
    checkpoint!.dispose()
    session.dispose()
  }
})

test('A bad blend input leaves the entire pose unchanged, traces to the weight and recovers on the next beat', () => {
  const plan = compileSignals(scene)
  const session = plan.game.create()
  session.send('drive', { pace: 4 })
  session.advanceTo(0.5)
  assert.equal(session.read(toe), 0.2)
  assert.equal(session.read(knee), 30)
  session.send('drive', { pace: 25 })
  const error = problem(session.tryAdvanceTo(0.625), 'signal.outOfRange')
  assert.deepEqual(plan.sourcePath(error.path), [
    'bindings',
    0,
    'signal',
    'steps',
    2,
    'weight',
    'source',
  ])
  assert.equal(session.read(toe), 0.2)
  assert.equal(session.read(knee), 30)
  session.send('drive', { pace: 8 })
  session.advanceTo(0.75)
  assert.equal(session.read(toe), 0.15)
  assert.equal(session.read(knee), 25)
  session.dispose()
})
test('Blending keeps ordered frames, units and clocks explicit for both the other signal and the normalized scalar weight', () => {
  const at = ['bindings', 0, 'signal', 'steps', 2]
  const bad = () => {
    const copy = structuredClone(scene)
    const step = copy.bindings[0].signal.steps[2]
    assert.ok(step.kind === 'blend')
    return { copy, step }
  }
  const unit = bad()
  unit.step.other.steps.pop()
  problem(compileSignalsResult(unit.copy), 'unit.mismatch', [...at, 'other', 'source', 'range', 'unit'])
  const space = bad()
  space.step.weight.source.space = 'Floor'
  problem(compileSignalsResult(space.copy), 'signal.space', [...at, 'weight', 'source', 'space'])
  const weight = bad()
  weight.step.weight.steps.pop()
  problem(compileSignalsResult(weight.copy), 'unit.mismatch', [
    ...at,
    'weight',
    'source',
    'range',
    'unit',
  ])
  const clock = bad()
  clock.step.other.steps.shift()
  problem(compileSignalsResult(clock.copy), 'signal.clock', [...at, 'other', 'source', 'clock'])
  const cyclic = bad()
  cyclic.step.other = cyclic.copy.bindings[0].signal
  problem(compileSignalsResult(cyclic.copy), 'declaration.cycle')
  const resampled = bad()
  resampled.copy.bindings[0].signal.steps.push({ kind: 'sample', clock: rig })
  problem(compileSignalsResult(resampled.copy), 'signal.resample', ['bindings', 0, 'signal', 'steps', 3])
})
test('The language service navigates independent references inside the other and weight branches', () => {
  const editor = languageTools()
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(scene))
    const file = { text, format, name: 'motion.signals.' + format }
    assert.deepEqual(editor.diagnostics(file), [])
    for (const [token, ordinal] of [
      ['speed', 0],
      ['elapsed', 1],
    ] as const) {
      const offset = text.lastIndexOf('"' + token + '"')
      assert.ok(offset > 0)
      assert.deepEqual(
        value(editor.definitions(file, offset + 2)).map((item) => item.path),
        [['game', 'entities', 0, 'components', ordinal, 'id']],
      )
      assert.deepEqual(
        value(editor.complete(file, offset + 1))
          .map((i) => i.label)
          .sort(),
        ['elapsed', 'speed'],
      )
    }
  }
})
test('A new bounded mix retains a tiny distance from the far endpoint without changing old interpolations', () => {
  const t = 1 - 2 ** -53
  const source = entity(
    'Source',
    component('left', 1e16),
    component('right', -1),
    component('ratio', t),
    derive('previous', interpolate(ref('left'), ref('right'), ref('ratio'))),
  )
  const weight = signal(ref('Source', 'ratio'), normalized(), rig)
  const before = signal(ref('Source', 'left'), range('m', 0, 1e16), rig)
  const after = signal(ref('Source', 'right'), range('m', -1, 0), rig)
  const scene = signals(
    'Test',
    game(source, figure),
    bind(inlet(toe, range('m', -1, 1e16), rig), blend(before, after, weight)),
  )
  const plan = compileSignals(scene)
  const sample = plan.game.create()
  sample.advanceTo(0.125)
  const expected = Number(10n ** 16n - (2n ** 53n - 1n)) / 2 ** 53
  assert.equal(sample.read(toe), expected)
  assert.equal(sample.read(ref('Source', 'previous')), 2)
  assert.deepEqual(plan.game.graph.operations.map((x) => x.id).sort(), [
    'math.blend',
    'math.interpolate',
  ])
  sample.dispose()
})

test('The bounded operation agrees with integer arithmetic for 4097 weights, handles finite extremes, and recovers rejected weights as data', () => {
  const source = entity(
    'Dial',
    component('value', -1),
    when(
      event('level'),
      recover(
        set('value', mix(-312575, 728421, payload())),
        onError({ code: 'math.weight', kind: 'rejection' }, emit('outOfBounds')),
      ),
    ),
  )
  const deck = compileGame(game(source))
  const run = deck.create()
  const cell = ref('Dial', 'value')
  for (let i = 0; i <= 4096; i++) {
    const n = BigInt(i)
    const expected = Number(-312575n * (4096n - n) + 728421n * n) / 4096
    run.send('level', i / 4096)
    assert.equal(run.read(cell), expected)
  }
  for (const ratio of [-Number.EPSILON, 1 + Number.EPSILON]) {
    const output = value(run.trySend('level', ratio))
    assert.deepEqual(
      output.map((o) => o.name),
      ['outOfBounds'],
    )
    assert.equal(run.read(cell), 728421)
  }
  const result = value(deck.failurePaths()).rules[0]
  assert.deepEqual(
    result.handled.map((s) => [s.code, s.kind]),
    [['math.weight', 'rejection']],
  )
  const huge = Number.MAX_VALUE
  for (const [a, b, w, y] of [
    [-huge, huge, 0.5, 0],
    [-huge, huge, 0.25, -huge / 2],
    [huge, 1, 1, 1],
    [-huge, 1, 0, -huge],
    [1e16, 1, 1 - 2 ** -53, 1 + 1e16 * 2 ** -53],
  ]) {
    const expr = value(deck.formula('Dial', mix(a, b, w)))
    assert.equal(value(expr.evaluate(run)), y)
  }
  const expr = value(deck.formula('Dial', mix(0, 1, 2)))
  const denied = problem(expr.evaluate(run), 'math.weight')
  assert.equal(denied.kind, 'rejection')
  assert.equal(denied.cause?.context.weight, 2)
  run.dispose()
})
