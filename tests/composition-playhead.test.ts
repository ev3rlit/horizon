import assert from 'node:assert/strict'
import test from 'node:test'
import { clock, instant, rate } from '../packages/engine/src/chrono'
import { compileScenario, cueAt, scenario } from '../packages/engine/src/scenario'
import {
  compileMotion,
  domainFeatures,
  floorAt,
  verticalBody,
  withFloor,
} from '../packages/engine/src/domains'
import { gameFeatures } from '../works/library'
import {
  declarationReader,
  declarationWriter,
  declarationSource,
} from '../packages/engine/src/authoring'
import {
  playhead,
  playheadResult,
  playWhen,
  pauseWhen,
  resumeWhen,
  stopWhen,
  seekWhen,
  compilePlayhead,
  compilePlayheadResult,
  track,
  pingPong,
  keyframe,
  clip,
  channel,
  compileClip,
  blendTree,
  blendAt,
  compileBlendTree,
} from '../packages/engine/src/animation'
import {
  event,
  field,
  numberInput,
  at,
  payload,
  when,
  entity,
  ref,
  component,
  game,
  compileGame,
  compileGameResult,
  restoreGame,
  seconds,
  issue,
  ok,
  err,
  frequency,
  cue,
  above,
  set,
  emit,
  derive,
  durationTicks,
  library,
  every,
  recover,
  onError,
  gameTick,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import {
  atTick,
  cadence,
  signal,
  signals,
  bind,
  inlet,
  compileSignals,
  animate,
  wire,
  type Signal,
} from '../packages/engine/src/signals'
import { quantity, range, accelerationRange } from '../packages/engine/src/units'

function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failed(r: Result<unknown>, code: string, path?: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  if (path) assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r)
  return r.error
}

const start = playWhen(event('play'))
const pause = pauseWhen(event('pause'))
const resume = resumeWhen(event('resume'))
const stop = stopWhen(event('stop'))
const seek = seekWhen(event('scrub'), payload())
const base = playhead('Film', start, pause)
const film = playhead(base, [resume, stop], seek)
const elapsed = ref('Film', 'elapsed')
const position = ref('Film', 'position')
const playing = ref('Film', 'playing')

test('Play restarts, resume preserves the cursor, seek preserves play state, and only a stop returns to a paused origin', () => {
  assert.deepEqual(film, playhead('Film', start, pause, resume, stop, seek))
  assert.deepEqual(take(playheadResult(ok(base), [ok(resume), stop], ok(seek))), film)
  const cause = err(issue('asset.missing', { path: ['take'] }))
  assert.deepEqual(playheadResult(ok(base), cause), cause)
  const plan = take(compilePlayheadResult(film))
  assert.ok(Object.isFrozen(plan.ir.controls[0].trigger))
  const source: Signal<'s', 'simulation'> = plan.time
  const active: Signal<'normalized', 'simulation'> = plan.playing
  assert.deepEqual(source.source.ref, elapsed)
  assert.deepEqual(active.source.ref, playing)
  const run = compileGame(game(plan.entity)).create()
  function read(t: number, microseconds: number, active: boolean) {
    run.advanceToTick(t)
    assert.equal(run.read(position), microseconds)
    assert.equal(run.read(elapsed), microseconds / 1e6)
    assert.equal(run.read(playing), +active)
  }
  read(123456, 0, false)
  run.send('play')
  read(200000, 76544, true)
  run.send('resume')
  read(300000, 176544, true)
  run.send('pause')
  read(400000, 176544, false)
  run.send('pause')
  read(500000, 176544, false)
  run.send('scrub', 0.1234565)
  read(600000, 123457, false)
  run.send('resume')
  read(700000, 223457, true)
  run.send('scrub', 2.25)
  read(700003, 2250003, true)
  run.send('play')
  read(710000, 9997, true)
  run.send('stop')
  read(800000, 0, false)
  run.dispose()
})
test('An integer model and restored ECS stay in step over irregular commands, including many changes at the same microsecond', () => {
  for (const format of ['json', 'yaml'] as const) {
    const play = declarationReader(compilePlayhead)[format](take(declarationWriter(format)(film)))
    const plan = compileGame(game(play.entity))
    const run = plan.create()
    let other: typeof run | undefined
    let clock = Number.MAX_SAFE_INTEGER - 86400e6 - 30000000
    let local = 0n
    let running = false
    let state = 11447
    const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0)
    for (let i = 0; i < 4096; i++) {
      const delta = i % 7 === 0 ? 0 : next() % 12347
      clock += delta
      if (running) local += BigInt(delta)
      const op = next() % 7
      const argument = next() % 86400001
      for (const branch of other ? [run, other] : [run]) {
        branch.advanceToTick(clock)
        if (op < 5) branch.send(['play', 'pause', 'resume', 'stop', 'scrub'][op], argument / 1000)
      }
      if (op === 0 || op === 3) local = 0n
      if (op === 0 || op === 2) running = true
      if (op === 1 || op === 3) running = false
      if (op === 4) local = BigInt(argument) * 1000n
      assert.equal(run.read(position), Number(local))
      assert.equal(run.read(elapsed), Number(local) / 1e6)
      assert.equal(run.read(playing), +running)
      if (other) assert.equal(other.read(position), Number(local))
      if (i % 1024 === 117) {
        other?.dispose()
        other = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
      }
    }
    assert.deepEqual(run.snapshot(), other!.snapshot())
    other!.dispose()
    run.dispose()
  }
})

test('Rejected seeks never move the origin, even when the clock is running. Scalar field access is validated as part of the event contract', () => {
  const fieldTime = field('to', numberInput(0, 10))
  const controller = compilePlayhead(
    playhead(film, seekWhen(event('jump', fieldTime), payload(fieldTime))),
  )
  const plan = compileGame(game(controller.entity))
  const run = plan.create()
  run.send('play')
  run.advanceTo(2.25)
  for (const value of [-0.01, 86400.000001]) {
    const before = run.snapshot()
    const error = failed(run.trySend('scrub', value), 'time.duration')
    assert.equal(error.kind, 'rejection')
    assert.equal(error.context.committed, false)
    assert.deepEqual(controller.sourcePath(error.path), ['controls', 4, 'seconds'])
    assert.deepEqual(run.snapshot(), before)
  }
  run.advanceTo(3.5)
  assert.equal(run.read(elapsed), 3.5)
  run.send('jump', { to: 1.75 })
  run.advanceTo(4)
  assert.equal(run.read(elapsed), 2.25)
  const bad = compilePlayhead(playhead('Wrong', seekWhen(event('scrub', fieldTime), payload('typo'))))
  const failure = failed(compileGameResult(game(bad.entity)), 'input.unknownField')
  assert.deepEqual(bad.sourcePath(failure.path), ['controls', 0, 'seconds', 'field'])
  run.dispose()
})
test('Repeated activation commands and negative static seeks have precise source paths in the authored declaration', () => {
  for (const format of ['json', 'yaml'] as const) {
    for (const [source, code, path] of [
      [
        playhead(film, playWhen(event('stop', 'again'))),
        'animation.controlConflict',
        ['controls', 5, 'trigger', 'name'],
      ],
      [
        playhead('Lamp', playWhen(at(seconds(0.5))), pauseWhen(at(seconds(0.50000001)))),
        'animation.controlConflict',
        ['controls', 1, 'trigger', 'time'],
      ],
      [playhead('Lamp', seekWhen(event('back'), -3)), 'time.duration', ['controls', 0, 'seconds']],
    ] as const) {
      const doc = declarationSource(take(declarationWriter(format)(source)), format)
      const issue = failed(compilePlayheadResult(take(doc.read())), code, [...path])
      assert.equal(doc.diagnose(issue)[0].match, 'exact')
    }
  }
})
test('Contact edges drive one clock without pausing an independent clock, while clips and blend trees share its output', () => {
  const contact = ref('Foot', 'contact')
  const film = compilePlayhead(
    playhead(
      'Step',
      playWhen(above(contact, 0)),
      pauseWhen(event('hold')),
      resumeWhen(event('continue')),
    ),
  )
  const background = compilePlayhead(playhead('Wind', playWhen(at(seconds(0)))))
  const m = (x: number) => quantity('m', x)
  const up = (to: number) =>
    clip(
      channel('height', pingPong(track('m', keyframe(seconds(0), m(0)), keyframe(seconds(1), m(to))))),
    )
  const motion = compileBlendTree(
    blendTree('m/s', blendAt(quantity('m/s', 0), up(0)), blendAt(quantity('m/s', 4), up(4))),
  )
  const pose = motion.signals(film.time, signal(ref('Foot', 'speed'), range('m/s', 0, 4), 'simulation'))
  const sway = compileClip(up(2)).signals(background.time)
  const foot = entity(
    'Foot',
    component('contact', 0),
    component('speed', 3),
    component('lift', 0),
    component('sway', 0),
    when(event('land'), set(contact, payload())),
    when(event('sample'), emit('at', gameTick())),
  )
  const step = cadence('pose', frequency(8))
  const target = (id: string) => inlet(ref('Foot', id), range('m', 0, 4), step)
  const definition = signals(
    'Pose',
    game(film.entity, background.entity, foot),
    bind(target('lift'), atTick(step, pose.height)),
    bind(target('sway'), atTick(step, sway.height)),
  )
  const inputs = [
    cue(seconds(0.125), 'land'),
    cue(seconds(0.5), 'hold'),
    cue(seconds(0.875), 'continue'),
    cue(seconds(1), 'land', 0),
    cue(seconds(1.25), 'land'),
  ]
  const plan = compileSignals(definition).game
  const run = plan.create({ inputs })
  const watch = plan.graph.rules.find((r) => r.entity === 'Step' && r.trigger.kind === 'above')
  assert.deepEqual(watch?.watches, ['Foot.contact'])
  assert.ok(watch?.reads.includes('$time'))
  const times = [0, 0, 1, 2, 3, 3, 3, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6].map((x) => x / 8)
  for (let i = 0; i < times.length; i++) {
    run.advanceTo(i / 8)
    assert.equal(run.read(ref('Foot', 'lift')), times[i] * 3, 'sample ' + i)
    assert.equal(run.read(ref('Foot', 'sway')), 2 * (1 - Math.abs(1 - i / 8)))
    assert.equal(run.read(ref('Wind', 'elapsed')), i / 8)
  }
  assert.equal(run.read(ref('Step', 'elapsed')), 0.75)
  run.dispose()
})

test('Tick conversion composes as ordinary algebra and handles rejected durations as replayable data', () => {
  const spec = game(
    entity(
      'Shot',
      derive('frame', durationTicks(0.0000005)),
      when(
        event('seek'),
        recover(emit('target', durationTicks(payload())), onError('time.duration', emit('refused'))),
      ),
    ),
  )
  const plan = compileGame(spec)
  const run = plan.create()
  assert.equal(run.read(ref('Shot', 'frame')), 1)
  for (const t of [-0.1, 0, 0.000000499, 0.0000005, 0.0000009, 400.75, 86400, 86400.1]) {
    const [out] = run.send('seek', t)
    if (t < 0 || t > 86400) assert.equal(out.name, 'refused')
    else assert.deepEqual([out.name, out.value], ['target', Math.round(t * 1e6)])
  }
  run.dispose()
})
test('The final authored day leaves an exact integer position and a sampleable scalar time port', () => {
  const stage = compilePlayhead(playhead('Light', playWhen(at(seconds(0))), seek))
  const run = compileGame(game(stage.entity)).create()
  run.send('scrub', 86400)
  run.advanceToTick(Number.MAX_SAFE_INTEGER - 86400e6)
  assert.equal(run.read(stage.position), Number.MAX_SAFE_INTEGER)
  assert.equal(run.read(stage.time.source.ref), stage.time.source.range.max)
  assert.ok(Number.isSafeInteger(Math.round(run.read(stage.time.source.ref) * 1e6)))
  run.dispose()
})
test('Equivalent periodic clocks cannot issue contradictory commands under different spellings', () => {
  for (const periodic of [every(seconds(0.5)), frequency(4, seconds(2))]) {
    failed(
      compilePlayheadResult(playhead('Step', playWhen(frequency(2)), pauseWhen(periodic))),
      'animation.controlConflict',
      ['controls', 1, 'trigger', periodic.kind === 'every' ? 'period' : 'count'],
    )
  }
  failed(compilePlayheadResult(playhead('Step', playWhen(frequency(1001)))), 'schedule.frequency', [
    'controls',
    0,
    'trigger',
    'count',
  ])
})

test('A compiled scenario can pause the lift without freezing physics. Its deployment loses the feature library and preserves every pose', () => {
  const physics = cadence('physics', frequency(4))
  const m = (value: number) => quantity('m', value)
  const lift = pingPong(track('m', keyframe(seconds(0), m(0)), keyframe(seconds(1), m(4))))
  const shape = { height: m(0), gravity: quantity('m/s2', 8), accepts: accelerationRange(0, 20) }
  const floor = floorAt(m(0), range('m', 0, 4))
  const stone = compileMotion(withFloor(verticalBody('Stone', physics, shape), floor))
  const stage = compilePlayhead(film)
  const features = library(domainFeatures)
  const definition = scenario(
    { clock: clock(instant('2026-12-19T00:00:00Z'), rate('1s')) },
    features.use('playhead', { id: film.id, controls: film.controls }),
    features.use('verticalBody', { id: 'Stone', clock: physics, ...shape, floor }),
    wire('Elevator', bind(stone.floor, atTick(physics, animate(lift, stage.time)))),
    cueAt('0s', 'play'),
    cueAt('500ms', 'pause'),
    cueAt('1s', 'resume'),
    cueAt('1500ms', 'scrub', 0.25),
  )
  const planned = compileScenario(definition, { features })
  const released = compileScenario(JSON.parse(JSON.stringify(planned.ir)))
  assert.deepEqual(released.ir, compileScenario(definition, { features: gameFeatures }).ir)
  assert.ok(!('compose' in released.ir))
  assert.deepEqual(
    planned.links?.map((link) => link.source),
    ['Film.elapsed'],
  )
  for (const plan of [planned, released]) {
    const run = plan.create()
    const expected = [0, 1, 2, 2, 2, 3, 4, 2, 3]
    for (const [i, y] of expected.entries()) {
      run.advanceTo(i / 4)
      assert.equal(run.read(ref('Stone', 'floor')), y, 'frame ' + i)
      assert.equal(run.time, i / 4)
    }
    run.dispose()
  }
})
