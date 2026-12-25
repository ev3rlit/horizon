import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import { keyframe, track, pingPong, smoothStep, hold } from '../packages/engine/src/animation'
import {
  compileGame,
  component,
  derive,
  entity,
  game,
  gameTime,
  frequency,
  seconds,
  ref,
  event,
  set,
  payload,
  when,
  restoreGame,
  type Result,
} from '../packages/engine/src/composition'
import {
  audioMeter,
  compileMeter,
  compileMotion,
  floorAt,
  verticalBody,
  withFloor,
} from '../packages/engine/src/domains'
import {
  animate,
  signal,
  atTick,
  bind,
  expose,
  convert,
  compileSignals,
  compileSignalsResult,
  inlet,
  cadence,
  remap,
  signals,
  type Signal,
} from '../packages/engine/src/signals'
import { accelerationRange, quantity, normalized, range } from '../packages/engine/src/units'

const fps = cadence('physics', frequency(4))
const m = (value: number) => quantity('m', value)
const lift = pingPong(track('m', keyframe(seconds(0), m(0), smoothStep()), keyframe(seconds(1), m(4))))
const time = signal(ref('Stage', 'elapsed'), range('s', 0, 20), 'simulation')
const stage = expose(entity('Stage', derive('elapsed', gameTime())), time)
const stone = compileMotion(
  withFloor(
    verticalBody('Stone', fps, {
      height: m(0),
      gravity: quantity('m/s2', 8),
      accepts: accelerationRange(0, 20),
    }),
    floorAt(m(0), range('m', 0, 4), 'contact'),
  ),
)
const height: Signal<'m', 'simulation'> = animate(lift, time)
const ride = signals('Ride', game(stage, stone.entity), bind(stone.floor, atTick(fps, height)))
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string, path: (string | number)[]) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
test('A game clock drives a moving floor through a typed track before contact integration and after a checkpoint', () => {
  for (const input of [ride, JSON.parse(JSON.stringify(ride)), parse(stringify(ride))]) {
    const plan = compileSignals(input)
    assert.deepEqual(plan.links[0].output, range('m', 0, 4))
    const rule = plan.game.graph.rules.find((r) => r.id === 'Ride#physics')!
    assert.deepEqual(rule.reads, ['Stage.elapsed'])
    assert.deepEqual(rule.writes, ['Stone.floor'])
    const run = compileGame(JSON.parse(JSON.stringify(plan.game.ir))).create()
    const y = ref('Stone', 'height'),
      floor = ref('Stone', 'floor')
    const samples = [0.625, 2, 3.375, 4, 3.375, 2, 0.625, 0, 0.625, 2, 3.375, 4]
    const positions: number[] = []
    let copy: typeof run | undefined
    for (const [i, expected] of samples.entries()) {
      const t = (i + 1) / 4
      run.advanceTo(t)
      assert.equal(run.read(floor), expected)
      positions.push(run.read(y))
      assert.ok(run.read(y) >= expected)
      if (t === 1) copy = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
    }
    assert.deepEqual(positions.slice(0, 5), [0.625, 2, 3.375, 4, 3.75])
    assert.equal(positions[7], 0)
    copy!.advanceTo(3)
    assert.deepEqual(copy!.snapshot(), run.snapshot())
    copy!.dispose()
    run.dispose()
  }
})

test('Meter amplitude selects a curve position explicitly and applies the resulting acceleration on the next tick', () => {
  const audio = compileMeter(audioMeter('Music', cadence('analysis', frequency(4))))
  const envelope = track(
    'm/s2',
    keyframe(seconds(0), quantity('m/s2', 2), hold()),
    keyframe(seconds(0.5), quantity('m/s2', 4), smoothStep()),
    keyframe(seconds(1), quantity('m/s2', 20)),
  )
  const level = remap(audio.amplitude, normalized(), range('s', 0, 1))
  const movement = animate(envelope, atTick(fps, level))
  const doc = signals('Envelope', game(audio.entity, stone.entity), bind(stone.gravity, movement))
  const plan = compileSignals(doc)
  assert.deepEqual(plan.links[0].output, accelerationRange(2, 20))
  const { inputs } = value(
    audio.read(8, new Float32Array([0.25, -0.25, 0.5, -0.5, 0.625, -0.625, 1, -1])),
  )
  const run = plan.game.create({ inputs })
  for (const [i, a] of [2, 2, 4, 6.5, 20].entries()) {
    run.advanceTo((i + 1) / 4)
    assert.equal(run.read(ref('Stone', 'gravity')), a)
  }
  run.dispose()
})

const head = ref('Clock', 'offset'),
  screen = ref('Readout', 'centimetres')
const elapsed = signal(head, range('s', -20, 20), fps)
const panel = inlet(screen, range('cm', 0, 400), fps)
const base = game(
  entity('Clock', component('offset', -1), when(event('seek'), set('offset', payload()))),
  entity('Readout', component('centimetres', 123)),
)
const wire = signals('Display', base, bind(panel, convert(animate(lift, elapsed), 'cm')))
const source = ['bindings', 0, 'signal', 'source']
const at = ['bindings', 0, 'signal', 'steps', 0, 'track']
test('An out-of-contract playhead rejects only its tick, retains the last result and locates the authored source', () => {
  const plan = compileSignals(wire)
  const run = plan.game.create()
  run.advanceTo(0.25)
  assert.equal(run.read(screen), 0)
  run.send('seek', 1.75)
  run.advanceTo(0.5)
  assert.equal(run.read(screen), 62.5)
  run.send('seek', 21)
  const result = run.tryAdvanceTo(0.75)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'signal.outOfRange')
  assert.deepEqual(plan.sourcePath(result.error.path), source)
  assert.equal(run.read(screen), 62.5)
  run.send('seek', 0.5)
  run.advanceTo(1)
  assert.equal(run.read(screen), 200)
  run.dispose()
})

test('A track consumes scalar seconds and checks every key, range, clock and source before a controller can run', () => {
  const malformed = structuredClone(wire)
  const step = malformed.bindings[0].signal.steps[0]
  assert.ok(step.kind === 'animate')
  step.track.keys[1].at = seconds(0)
  const text = value(declarationWriter('yaml')(malformed))
  const error = problem(compileSignalsResult(parse(text)), 'animation.order', [...at, 'keys', 1, 'at'])
  const [location] = declarationSource(text, 'yaml').diagnose(error)
  assert.equal(text.slice(location.start.offset, location.end.offset), '0')
  const badUnit = structuredClone(wire)
  badUnit.bindings[0].signal.source.range.unit = 'ms'
  problem(compileSignalsResult(badUnit), 'unit.mismatch', [...source, 'range', 'unit'])
  const badFrame = structuredClone(wire)
  badFrame.bindings[0].signal.source.space = 'Level'
  problem(compileSignalsResult(badFrame), 'signal.space', [...source, 'space'])
  const wrongClock = structuredClone(wire)
  wrongClock.bindings[0].signal.source.clock = 'audio'
  problem(compileSignalsResult(wrongClock), 'signal.clock', ['bindings', 0, 'target', 'clock'])
  const beyond = structuredClone(wire)
  beyond.bindings[0].signal.source.range.max = 1e10
  problem(compileSignalsResult(beyond), 'animation.time', [...source, 'range', 'max'])
  const short = structuredClone(wire)
  short.bindings[0].target.range.max = 399
  problem(compileSignalsResult(short), 'signal.range', ['bindings', 0, 'target', 'range'])
})

test('A time-warp track can drive another track and reports a derived overflow at the actual key list', () => {
  function warp(end: number) {
    return track('s', keyframe(seconds(0), quantity('s', 1)), keyframe(seconds(1), quantity('s', end)))
  }
  const view = (end: number) =>
    signals('Display', base, bind(panel, convert(animate(lift, animate(warp(end), elapsed)), 'cm')))
  const plan = compileSignals(view(0))
  const run = plan.game.create()
  run.send('seek', 0.25)
  run.advanceTo(0.25)
  assert.equal(run.read(screen), 337.5)
  run.dispose()
  const text = value(declarationWriter('json')(view(1e12)))
  const source = declarationSource(text, 'json')
  const error = problem(compileSignalsResult(JSON.parse(text)), 'animation.time', [...at, 'keys'])
  const [location] = source.diagnose(error)
  assert.equal(location.match, 'exact')
  assert.equal(JSON.parse(text.slice(location.start.offset, location.end.offset))[1].value.value, 1e12)
})
