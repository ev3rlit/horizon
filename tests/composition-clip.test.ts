import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from 'yaml'
import { declarationWriter } from '../packages/engine/src/authoring'
import {
  channel,
  clip,
  clipResult,
  compileClip,
  compileClipResult,
  compileTrack,
  hold,
  keyframe,
  loop,
  pingPong,
  smoothStep,
  track,
  type Pose,
} from '../packages/engine/src/animation'
import {
  component,
  derive,
  entity,
  err,
  frequency,
  game,
  gameTime,
  issue,
  ok,
  ref,
  restoreGame,
  seconds,
  type Result,
} from '../packages/engine/src/composition'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  inlet,
  signal,
  signals,
  type Signal,
} from '../packages/engine/src/signals'
import { normalized, quantity, range } from '../packages/engine/src/units'

function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
function problem(input: Result<unknown>, code: string, path: (string | number)[]) {
  if (input.ok) assert.fail(code)
  assert.equal(input.error.code, code, JSON.stringify(input.error))
  assert.deepEqual(input.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(input.error)), input.error)
  return input.error
}

const travel = channel(
  'reach',
  loop(
    track(
      'm',
      keyframe(seconds(0), quantity('m', -0.4)),
      keyframe(seconds(0.5), quantity('m', 0.4)),
      keyframe(seconds(1), quantity('m', -0.4)),
    ),
  ),
)
const foot = channel(
  'clearance',
  pingPong(
    track(
      'm',
      keyframe(seconds(0), quantity('m', 0), smoothStep()),
      keyframe(seconds(0.25), quantity('m', 0.16)),
    ),
  ),
)
const tilt = channel(
  'angle',
  track(
    'deg',
    keyframe(seconds(0), quantity('deg', -20), hold()),
    keyframe(seconds(0.75), quantity('deg', 30)),
  ),
)
const lamp = channel(
  'light',
  track(
    'normalized',
    keyframe(seconds(0), quantity('normalized', 1)),
    keyframe(seconds(2), quantity('normalized', 1)),
  ),
)
const stride = clip(travel, foot)
const motion = clip(stride, tilt, lamp)

test('Clip composition keeps the declared channels, independent durations and exact units at one playhead', () => {
  assert.deepEqual(clip(clip(travel, foot), [tilt, lamp]), clip(travel, clip(foot, tilt, lamp)))
  assert.deepEqual(clip([stride, clip(tilt)], lamp), motion)
  assert.deepEqual(value(clipResult(ok(stride), [tilt, ok(lamp)])), motion)
  const plan = compileClip(motion)
  const frame: Pose<typeof motion> = value(plan.read(0.25))
  assert.deepEqual(frame, {
    reach: quantity('m', 0),
    clearance: quantity('m', 0.16),
    angle: quantity('deg', -20),
    light: quantity('normalized', 1),
  })
  assert.equal(plan.duration, 2)
  assert.equal(value(plan.read(0.75)).angle.value, 30)
  assert.equal(value(plan.read(4.25)).clearance.value, 0.16)
  assert.equal(value(plan.read(-0.25)).reach.value, -0.4)
  assert.deepEqual(plan.bounds.reach, range('m', -0.4, 0.4))
  assert.deepEqual(plan.bounds.light, range('normalized', 1, 1))
  assert.ok(Object.isFrozen(plan.ir.channels[0].track.keys[0].value))
  assert.ok(Object.isFrozen(frame) && Object.isFrozen(frame.angle))
  const denied = err(issue('asset.missing', { kind: 'rejection', path: ['data', 'motion'] }))
  assert.deepEqual(clipResult(ok(stride), denied, tilt), denied)
})

test('Named channels at an arbitrary shared time equal standalone tracks in every source format', () => {
  const expected = motion.channels.map((x) => [x.id, compileTrack(x.track)] as const)
  const text = value(declarationWriter('yaml')(motion))
  for (const data of [structuredClone(motion), JSON.parse(JSON.stringify(motion)), parse(text)]) {
    const plan = value(compileClipResult(data))
    data.channels[0].track.keys[1].value.value = 99
    assert.deepEqual(plan.ir, motion)
    for (let i = 0; i < 513; i++) {
      const t = (((i * 7919) % 65537) - 16384) / 8192
      const actual = value(plan.read(t))
      assert.deepEqual(actual, Object.fromEntries(expected.map(([id, p]) => [id, value(p.read(t))])))
    }
  }
})

test('A shared signal lowers into ordinary per-channel bindings, including a constant channel, and recovers its playhead from the game', () => {
  const beat = cadence('pose', frequency(8))
  const clock = signal(ref('Stage', 'elapsed'), range('s', 0, 20), 'simulation')
  const plan = compileClip(motion)
  const pose = plan.signals(atTick(beat, clock))
  const tilt: Signal<'deg', typeof beat> = pose.angle
  const ankle = ref('Rig', 'height'),
    knee = ref('Rig', 'pitch'),
    beam = ref('Rig', 'beam')
  const rig = entity('Rig', component('height', 0), component('pitch', 0), component('beam', 0))
  const linked = compileSignals(
    signals(
      'Locomotion',
      game(entity('Stage', derive('elapsed', gameTime())), rig),
      bind(inlet(ankle, range('m', 0, 0.16), beat), pose.clearance),
      bind(inlet(knee, range('deg', -30, 30), beat), tilt),
      bind(inlet(beam, normalized(), beat), pose.light),
    ),
  )
  assert.deepEqual(linked.game.graph.rules[0].reads, ['Stage.elapsed'])
  const run = linked.game.create()
  run.advanceTo(0.25)
  const copy = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
  for (let i = 3; i <= 24; i++) {
    run.advanceTo(i / 8)
    const expected = value(plan.read(i / 8))
    assert.equal(run.read(ankle), expected.clearance.value)
    assert.equal(run.read(knee), expected.angle.value)
    assert.equal(run.read(beam), expected.light.value)
  }
  copy.advanceTo(3)
  assert.deepEqual(run.snapshot(), copy.snapshot())
  copy.dispose()
  run.dispose()
})

test('Invalid channel names, duplicate names, bad key units and nonrepresentable times fail without a partial pose', () => {
  const duplicate = problem(compileClipResult(clip(stride, travel)), 'animation.duplicate', [
    'channels',
    2,
    'id',
  ])
  assert.equal(duplicate.context.first, 0)
  const invalid = JSON.parse(JSON.stringify(motion))
  invalid.channels[1].track.keys[1].value.unit = 'deg'
  problem(compileClipResult(invalid), 'unit.mismatch', ['channels', 1, 'track', 'keys', 1, 'value'])
  problem(compileClipResult(clip(channel('not a name', tilt.track))), 'schema.invalid', [
    'channels',
    0,
    'id',
  ])
  problem(compileClipResult(clip()), 'schema.invalid', ['channels'])
  for (const t of [Number.NaN, Infinity, 1e15])
    problem(compileClip(motion).read(t), 'animation.time', ['time'])
  const safe = compileClip(clip(channel('constructor', travel.track), channel('toString', tilt.track)))
  const frame = value(safe.read(0.25))
  assert.deepEqual(frame.constructor, quantity('m', 0))
  assert.deepEqual(frame.toString, quantity('deg', -20))
})
