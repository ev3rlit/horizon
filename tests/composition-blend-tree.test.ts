import test from 'node:test'
import assert from 'node:assert/strict'
import {
  declarationReader,
  declarationSource,
  declarationWriter,
} from '../packages/engine/src/authoring'
import {
  blendAt,
  blendTree,
  blendTreeResult,
  compileBlendTree,
  compileBlendTreeResult,
  clip,
  channel,
  track,
  pingPong,
  keyframe,
  type Pose,
} from '../packages/engine/src/animation'
import {
  component,
  compileGameResult,
  entity,
  game,
  when,
  event,
  set,
  payload,
  frequency,
  derive,
  gameTime,
  ref,
  seconds,
  restoreGame,
  ok,
  err,
  issue,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import {
  bind,
  inlet,
  signal,
  atTick,
  cadence,
  signals,
  compileSignals,
  compileSignalsResult,
  type Signals,
  type Signal,
} from '../packages/engine/src/signals'
import { range, quantity, convert, type Quantity } from '../packages/engine/src/units'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string, path?: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  if (path) assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const m = (n: number) => quantity('m', n)
const velocity = (n: number) => quantity('m/s', n)
const degrees = (n: number) => quantity('deg', n)
function motion(lift: number, tilt: number, reverse = false) {
  const height = channel(
    'height',
    pingPong(track('m', keyframe(seconds(0), m(0)), keyframe(seconds(0.5), m(lift)))),
  )
  const angle = channel(
    'angle',
    track('deg', keyframe(seconds(0), degrees(tilt)), keyframe(seconds(1), degrees(tilt))),
  )
  return reverse ? clip(angle, height) : clip(height, angle)
}
const idle = motion(0, -10)
const walk = motion(0.125, 20, true)
const sprint = motion(0.375, 60)
const stand = blendAt(velocity(0), idle)
const march = blendAt(convert(quantity('km/h', 10.8), 'm/s'), walk)
const run = blendAt(velocity(7), sprint)
const stroll = blendTree('m/s', stand, march)
const gait = blendTree(stroll, run)

test('A blend tree is reusable and matches channels by name. Stops use the axis unit, never a particular game variable', () => {
  assert.deepEqual(gait, blendTree('m/s', stand, march, run))
  assert.deepEqual(value(blendTreeResult(ok(stroll), ok(run))), gait)
  const failure = err(issue('asset.unavailable', { path: ['clip'] }))
  assert.deepEqual(blendTreeResult(ok(stroll), failure), failure)
  const plan = value(compileBlendTreeResult(gait))
  const mid: Pose<typeof idle> = value(plan.read(0.5, velocity(5)))
  const typed: Quantity<'deg'> = mid.angle
  assert.deepEqual(typed, degrees(40))
  assert.deepEqual(mid.height, m(0.25))
  assert.deepEqual(plan.bounds, { height: range('m', 0, 0.375), angle: range('deg', -10, 60) })
  assert.equal(plan.duration, 1)
  assert.ok(Object.isFrozen(plan.ir.stops[0].clip.channels[0].track.keys))
  assert.deepEqual(Object.keys(mid), ['height', 'angle'])
  for (const [axis, expected] of [
    [-1, 0],
    [0, 0],
    [1.5, 0.0625],
    [3, 0.125],
    [7, 0.375],
    [11, 0.375],
  ]) {
    assert.equal(value(plan.read(0.5, velocity(axis))).height.value, expected)
  }
  assert.equal(value(plan.read(0.75, velocity(5))).height.value, 0.125)
  const parsed = JSON.parse(JSON.stringify(gait))
  const detached = compileBlendTree(parsed)
  parsed.stops[0].at.value = 10
  assert.deepEqual(detached.ir, gait)
})

test('A driver API, serialized wires and restored ECS agree with an independent piecewise solution through backward and forward speed changes', () => {
  const fps = cadence('pose', frequency(16))
  const time = atTick(fps, signal(ref('Actor', 'time'), range('s', 0, 100), 'simulation'))
  const speed = atTick(fps, signal(ref('Actor', 'speed'), range('m/s', -4, 16), 'input'))
  const height = ref('Rig', 'height'),
    angle = ref('Rig', 'angle')
  const actor = entity(
    'Actor',
    component('speed', 0),
    derive('time', gameTime()),
    when(event('drive'), set('speed', payload())),
  )
  const plain = game(actor, entity('Rig', component('height', 0), component('angle', -10)))
  const plan = compileBlendTree(gait)
  const out = plan.signals(time, speed)
  const heel: Signal<'m', typeof fps> = out.height
  const links = signals(
    'Pose',
    plain,
    bind(inlet(height, range('m', 0, 0.375), fps), heel),
    bind(inlet(angle, range('deg', -10, 60), fps), out.angle),
  )
  for (const format of ['json', 'yaml'] as const) {
    const read = declarationReader(compileBlendTree)[format](value(declarationWriter(format)(gait))).read
    const linked = declarationReader(compileSignals)[format](value(declarationWriter(format)(links)))
    const session = linked.game.create()
    let restored: typeof session | undefined
    for (let n = 1; n <= 512; n++) {
      const v = (((n * 71) % 161) - 32) / 8
      const t = n / 16
      session.send('drive', v)
      session.advanceTo(t)
      const phase = 1 - Math.abs((n % 16) - 8) / 8
      const x = Math.min(7, Math.max(0, v))
      const peak = x <= 3 ? x / 24 : 0.125 + (x - 3) / 16
      const pose = value(read(t, velocity(v)))
      assert.ok(Math.abs(pose.height.value - phase * peak) < 1e-14)
      assert.ok(Math.abs(pose.angle.value - (x * 10 - 10)) < 1e-12)
      assert.equal(session.read(height), pose.height.value)
      assert.equal(session.read(angle), pose.angle.value)
      if (restored) {
        restored.send('drive', v)
        restored.advanceTo(t)
      }
      if (n === 257) restored = restoreGame(JSON.parse(JSON.stringify(session.snapshot())))
    }
    assert.deepEqual(restored!.snapshot(), session.snapshot())
    restored!.dispose()
    session.dispose()
  }
})

test('No implicit channel order, unit conversion or missing bone fallback enters the playback graph', () => {
  type MutableCurve = { unit: string; keys: { at: number; value: { unit: string } }[] }
  type MutableInput = {
    stops: {
      at: { unit: string; value: number }
      clip: { channels: { id: string; track: MutableCurve }[] }
    }[]
  }
  const broken = (edit: (data: MutableInput) => void, code: string, path: SourcePath) => {
    const data = JSON.parse(JSON.stringify(gait))
    edit(data)
    const text = value(declarationWriter('yaml')(data))
    const file = declarationSource(text, 'yaml')
    const error = problem(compileBlendTreeResult(value(file.read())), code, path)
    assert.equal(file.diagnose(error)[0].match, 'exact')
    return error
  }
  broken((d) => (d.stops[2].at.value = 2), 'animation.stopOrder', ['stops', 2, 'at'])
  broken((d) => (d.stops[0].at.unit = 'm'), 'unit.mismatch', ['stops', 0, 'at'])
  const missing = broken((d) => d.stops[1].clip.channels.pop(), 'animation.channelMissing', [
    'stops',
    1,
    'clip',
    'channels',
  ])
  assert.equal(missing.context.id, 'height')
  broken((d) => (d.stops[1].clip.channels[0].id = 'blink'), 'animation.channelUnknown', [
    'stops',
    1,
    'clip',
    'channels',
    0,
    'id',
  ])
  broken((d) => (d.stops[1].clip.channels[0].track.keys[1].at = 0), 'animation.order', [
    'stops',
    1,
    'clip',
    'channels',
    0,
    'track',
    'keys',
    1,
    'at',
  ])
  broken(
    (d) => {
      const t = d.stops[1].clip.channels[0].track
      t.unit = 'rad'
      for (const key of t.keys) key.value.unit = 'rad'
    },
    'unit.mismatch',
    ['stops', 1, 'clip', 'channels', 0, 'track', 'unit'],
  )
  const dynamic = compileBlendTree(JSON.parse(JSON.stringify(gait)) as unknown)
  problem(dynamic.read(1, quantity('m', 1)), 'unit.mismatch', ['driver', 'unit'])
  problem(dynamic.read(Infinity, velocity(3)), 'animation.time', ['time'])
  problem(dynamic.read(0, velocity(NaN)), 'schema.invalid', ['driver', 'value'])
  assert.deepEqual(
    value(dynamic.read(0.5, convert(quantity('km/h', 18), 'm/s'))),
    value(dynamic.read(0.5, velocity(5))),
  )
})

test('The authored channel order is stable even at a stop whose clip stores the channels in a different order', () => {
  const plan = compileBlendTree(gait)
  for (const n of [0, 1.5, 3, 3.000001, 7, 70])
    assert.deepEqual(Object.keys(value(plan.read(0.5, velocity(n)))), ['height', 'angle'])
})
test('A 128-stop driver reads just two inputs at a single operation site per channel without exhausting a clock or duplicating its sources', () => {
  const more = Array.from({ length: 127 }, (_, i) =>
    blendAt(velocity(i + 1), motion((i + 1) / 64, i + 1, i % 2 === 0)),
  )
  const many = compileBlendTree(blendTree('m/s', blendAt(velocity(0), motion(0, 0)), more))
  const fps = cadence('pose', frequency(4))
  const t = signal(ref('Stage', 't'), range('s', 0, 1), fps)
  const v = signal(ref('Stage', 'v'), range('m/s', 0, 128), fps)
  const height = ref('Rig', 'height'),
    angle = ref('Rig', 'angle')
  const source = game(
    entity(
      'Stage',
      component('t', 0.5),
      component('v', 111.25),
      when(event('drive'), set('v', payload())),
    ),
    entity('Rig', component('height', 0), component('angle', 0)),
  )
  const out = many.signals(t, v)
  const doc = signals(
    'Lift',
    source,
    bind(inlet(height, range('m', 0, 2), fps), out.height),
    bind(inlet(angle, range('deg', 0, 128), fps), out.angle),
  )
  const linked = compileSignals(JSON.parse(JSON.stringify(doc)))
  assert.deepEqual(linked.links[0].sources, ['Stage.t', 'Stage.v'])
  assert.deepEqual(
    linked.game.graph.operations.map((op) => op.id),
    ['animation.blend', 'animation.blend'],
  )
  assert.equal(linked.game.ir.entities[0].rules[0].effects.length, 6)
  const session = linked.game.create()
  for (const [i, x] of [111.25, 0, 78, 90.5, 127, 128].entries()) {
    session.send('drive', x)
    session.advanceTo((i + 1) / 4)
    assert.equal(session.read(angle), Math.min(127, x))
    assert.equal(session.read(height), Math.min(127, x) / 64)
  }
  session.send('drive', 150)
  const denied = problem(session.tryAdvanceTo(1.75), 'signal.outOfRange')
  assert.deepEqual(linked.sourcePath(denied.path), [
    'bindings',
    0,
    'signal',
    'steps',
    0,
    'driver',
    'source',
  ])
  assert.equal(session.read(angle), 127)
  session.dispose()
})

test('An imported projection revalidates the driver and every stop, including inactive branches of deployed IR', () => {
  const tick = cadence('pose', frequency(4))
  const time = signal(ref('Stage', 'time'), range('s', 0, 1), tick)
  const speed = signal(ref('Stage', 'speed'), range('m/s', 0, 8), tick)
  const height = compileBlendTree(gait).signals(time, speed).height
  const source = signals(
    'Player',
    game(entity('Stage', component('time', 0.5), component('speed', 0), component('y', 0))),
    bind(inlet(ref('Stage', 'y'), range('m', 0, 1), tick), height),
  )
  const plan = compileSignals(source)
  const base = ['bindings', 0, 'signal', 'steps', 0] as const
  const where = [...base, 'driver', 'source']
  type Projection = Extract<
    Signals['bindings'][number]['signal']['steps'][number],
    { kind: 'blendTracks' }
  >
  function corrupt(edit: (step: Projection) => void) {
    const copy = structuredClone(source)
    const step = copy.bindings[0].signal.steps[0]
    assert.ok(step.kind === 'blendTracks')
    edit(step)
    return compileSignalsResult(copy)
  }
  problem(
    corrupt((s) => (s.driver.source.clock = 'input')),
    'signal.clock',
    [...where, 'clock'],
  )
  problem(
    corrupt((s) => (s.driver.source.space = 'ramp')),
    'signal.space',
    [...where, 'space'],
  )
  problem(
    corrupt((s) => (s.driver.source.range.unit = 'km/h')),
    'unit.mismatch',
    [...where, 'range', 'unit'],
  )
  problem(
    corrupt((s) => (s.driver.source.ref.component = 'absent')),
    'signal.reference',
    [...where, 'ref'],
  )
  problem(
    corrupt((s) => (s.channel.stops[2].at = 3)),
    'animation.stopOrder',
    [...base, 'channel', 'stops', 2, 'at'],
  )
  problem(
    corrupt((s) => (s.channel.stops[1].track.keys[1].at = seconds(0))),
    'animation.order',
    [...base, 'channel', 'stops', 1, 'track', 'keys', 1, 'at'],
  )
  const deployed = JSON.parse(JSON.stringify(plan.game.ir))
  const effects = deployed.entities[0].rules[0].effects
  const index = effects.findIndex((e: { kind: string }) => e.kind === 'set')
  assert.notEqual(index, -1)
  effects[index].value.options.stops[2].at = 2
  problem(compileGameResult(deployed), 'animation.stopOrder', [
    'entities',
    0,
    'rules',
    0,
    'effects',
    index,
    'value',
    'options',
    'stops',
    2,
    'at',
  ])
})
