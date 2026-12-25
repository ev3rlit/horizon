import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  entity,
  game,
  frequency,
  seconds,
  restoreGame,
  ref,
  when,
  emit,
  type Result,
} from '../packages/engine/src/composition'
import { declarationWriter, declarationReader } from '../packages/engine/src/authoring'
import {
  audioMeter,
  compileMeter,
  rms,
  verticalBody,
  compileMotion,
  compileMotionResult,
  motionSchema,
} from '../packages/engine/src/domains'
import {
  normalized,
  accelerationRange,
  quantity,
  distance,
  meters,
  per,
  convert,
} from '../packages/engine/src/units'
import { atTick, bind, cadence, compileSignals, signals, remap } from '../packages/engine/src/signals'

function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
const shape = {
  height: distance(meters(100)),
  velocity: quantity('m/s', 3),
  gravity: per(quantity('N', 12), convert(quantity('g', 3000), 'kg')),
  accepts: accelerationRange(0, 20),
}
const physics = cadence('physics', frequency(60))
const falling = verticalBody('Crate', physics, shape)
const y = ref('Crate', 'height'),
  vy = ref('Crate', 'velocity')
function near(actual: number, expected: number, limit = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= limit, actual + ' vs ' + expected)
}
test('Force divided by mass supplies constant gravity. Exact kinematics agree across fixed rates and compilation from authored expressions', () => {
  for (const [beats, window] of [
    [7, 1],
    [60, 1],
    [60, 1.001],
    [71, 2],
    [23, 0.5],
  ]) {
    const clock = cadence('physics', frequency(beats, seconds(window)))
    const body = verticalBody('Crate', clock, shape)
    const docs = [
      body,
      ...(['yaml', 'json'] as const).map((format) =>
        declarationReader(motionSchema.parse)[format](value(declarationWriter(format)(body))),
      ),
    ]
    for (const data of docs) {
      const motion = compileMotion(data)
      const gamePlan = compileGame(game(motion.entity))
      const run = gamePlan.create()
      for (let i = 1; i <= beats * 3; i++) {
        const time = (i * window) / beats
        run.advanceTo(Math.round(time * 1e6) / 1e6)
        near(run.read(y), 100 + 3 * time - 2 * time * time)
        near(run.read(vy), 3 - 4 * time)
      }
      assert.equal(run.read(ref('Crate', 'gravity')), 4)
      run.dispose()
    }
  }
  if (false) {
    // @ts-expect-error The initial height is a length.
    verticalBody('Crate', physics, { ...shape, height: quantity('s', 1) })
    // @ts-expect-error A force is not an acceleration.
    verticalBody('Crate', physics, { ...shape, gravity: quantity('N', 1) })
  }
})
test('Signed PCM becomes portable replay inputs. Held measurements feed the next physical step and remain exact after restore', () => {
  const meter = compileMeter(audioMeter('Music', cadence('meter', frequency(4)), rms()))
  const body = compileMotion(falling)
  const level = atTick(physics, meter.amplitude)
  const control = remap(level, normalized(), accelerationRange(2, 20))
  const linked = compileSignals(
    signals(
      'Link',
      game(meter.entity, body.entity, entity('Logger', when(physics.trigger, emit('height', y)))),
      bind(body.gravity, control),
    ),
  )
  const plan = compileGame(JSON.parse(JSON.stringify(linked.game.ir)))
  const a = Float32Array.of(1, -1, -0.5, 0.5, 0.25, -0.25, 0, 0)
  const { inputs } = value(meter.read(8, a))
  const trace: number[] = []
  const run = plan.create({ inputs, onEmit: (row) => trace.push(row.value) })
  run.advanceTo(0.538)
  const restored = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
  run.advanceTo(1.25)
  restored.advanceTo(1.25)
  assert.deepEqual(restored.snapshot(), run.snapshot())
  const levels = [0, 1, 0.5, 0.25, 0]
  assert.equal(trace.length, 75)
  for (let i = 1; i <= trace.length; i++) {
    const t = i / 60
    let expected = 100 + 3 * t
    for (let k = 0; k < levels.length; k++) {
      const remaining = Math.max(0, t - k / 4)
      const duration = Math.min(0.25, remaining)
      expected -= (2 + 18 * levels[k]) * duration * (remaining - duration / 2)
    }
    near(trace[i - 1], expected, 1e-10)
  }
  near(run.read(vy), 3 - 0.25 * (2 + 20 + 11 + 6.5 + 2))
  assert.equal(run.read(ref('Crate', 'gravity')), 2)
})
test('Invalid units, negative magnitudes, unsafe rates and equations retain the offending member path', () => {
  function refused(input: unknown, code: string, ...path: (string | number)[]) {
    const result = compileMotionResult(input)
    if (result.ok) assert.fail(code)
    assert.equal(result.error.code, code, JSON.stringify(result.error))
    assert.deepEqual(result.error.path, path)
    assert.deepEqual(JSON.parse(JSON.stringify(result.error)), result.error)
  }
  refused({ ...falling, gravity: quantity('N', 12) }, 'unit.mismatch', 'gravity')
  refused({ ...falling, accepts: accelerationRange(-2, 20) }, 'motion.magnitude', 'accepts', 'min')
  refused({ ...falling, velocity: quantity('km/h', 12) }, 'unit.mismatch', 'velocity')
  refused({ ...falling, gravity: quantity('m/s2', 25) }, 'unit.outOfRange', 'gravity')
  refused(
    { ...falling, gravity: per(quantity('N', 12), quantity('kg', 0)) },
    'math.divideByZero',
    'gravity',
    'right',
  )
  refused(
    { ...falling, clock: cadence('fast', frequency(1001)) },
    'schedule.frequency',
    'clock',
    'trigger',
    'count',
  )
})
test('A failed integration commits neither velocity nor height and restores to the same next step', () => {
  const body = compileMotion(
    verticalBody('Box', cadence('physics', frequency(1)), {
      ...shape,
      height: quantity('m', Number.MAX_VALUE),
      velocity: quantity('m/s', Number.MAX_VALUE),
    }),
  )
  const run = compileGame(game(body.entity)).create()
  const before = run.inspect().values
  const outcome = run.tryAdvanceTo(1)
  assert.equal(outcome.ok, false)
  if (!outcome.ok) assert.equal(outcome.error.code, 'math.nonFinite')
  assert.deepEqual(run.inspect().values, before)
  const reloaded = restoreGame(run.snapshot())
  assert.deepEqual(reloaded.tryAdvanceTo(2), run.tryAdvanceTo(2))
  assert.deepEqual(reloaded.snapshot(), run.snapshot())
})
