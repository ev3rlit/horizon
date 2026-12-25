import assert from 'node:assert/strict'
import test from 'node:test'
import {
  atomic,
  compileGame,
  emit,
  entity,
  err,
  event,
  fail,
  game,
  issue,
  ok,
  seconds,
  sequence,
  when,
  type Output,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  music,
  musicResult,
  stem,
  crossfade,
  onOutput,
  replaceRoute,
  removeRoute,
  removeStem,
  compileMusic,
  compileMusicResult,
  soundtrack,
  soundtrackResult,
  compileSoundtrack,
  compileSoundtrackResult,
} from '../packages/engine/src/audio'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function fault(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const cue = (time: number, name: string, entity = 'Watch'): Output => ({
  time,
  name,
  entity,
  value: 1,
  rule: entity + '.report',
})
const combat = music(
  'Combat',
  stem('ambient'),
  stem('battle'),
  onOutput('engage', crossfade('battle', seconds(2)), 'Watch'),
  onOutput('clear', crossfade('ambient', seconds(5))),
)
const alarm = music(
  'Alarm',
  combat,
  stem('siren'),
  onOutput('alert', crossfade('siren', seconds(1))),
  onOutput('silence', crossfade('ambient', seconds(0))),
)
function close(a: readonly number[], b: readonly number[], epsilon = 1e-12) {
  assert.equal(a.length, b.length)
  a.forEach((g, i) => assert.ok(Math.abs(g - b[i]) < epsilon, a.join() + ' vs ' + b.join()))
}

for (const format of ['json', 'yaml'] as const) {
  const round = (doc: unknown) =>
    value(declarationSource(value(declarationWriter(format)(doc)), format, 'alarm.' + format).read())
  test(format + ' · only committed outputs reach a score and transport never replays an effect', () => {
    const messages: Output[] = []
    const run = compileGame(
      game(
        entity(
          'Watch',
          when(event('falseAlarm'), atomic(emit('alert'), fail('tower.empty'))),
          when(event('spot'), sequence(emit('engage'), fail('tower.busy'))),
          when(event('ring'), emit('alert')),
          when(event('leave'), emit('clear')),
        ),
      ),
    ).create({ onEmit: (o) => messages.push(o) })
    assert.equal(run.trySend('falseAlarm').ok, false)
    assert.equal(messages.length, 0)
    assert.equal(run.trySend('spot').ok, false)
    run.advanceTo(1)
    run.send('ring')
    run.advanceTo(1.5)
    run.send('leave')
    const entry = soundtrack(alarm, messages.slice(0, 2))
    const mix = value(compileSoundtrackResult(round(soundtrack(entry, messages[2]))))
    assert.deepEqual(
      mix.music.stems.map((s) => s.id),
      ['ambient', 'battle', 'siren'],
    )
    assert.deepEqual(
      mix.transitions.map((x) => x.output),
      [0, 1, 2],
    )
    assert.deepEqual(value(mix.read(6.5)).gains, [1, 0, 0])
    close(value(mix.read(1.5)).gains, [0.5, 0.5, Math.SQRT1_2])
    close(value(mix.read(1)).gains, [Math.SQRT1_2, Math.SQRT1_2, 0])
    close(value(mix.read(4)).gains, [Math.sqrt(3) / 2, 1 / Math.sqrt(12), 1 / Math.sqrt(6)])
    assert.equal(value(mix.read(4)).target, 'ambient')
    assert.equal(value(mix.read(4)).progress, 0.5)
    assert.deepEqual(value(mix.read(-1)).gains, [1, 0, 0])
    assert.deepEqual(
      messages.map((m) => m.name),
      ['engage', 'alert', 'clear'],
    )
    assert.deepEqual(mix.ir.outputs, messages)
    assert.notEqual(mix.ir.outputs[0], messages[0])
  })
}

test('entity selection, repeated requests, cuts and equal ticks use committed order', () => {
  const events = [
    cue(0, 'other'),
    cue(0.25, 'engage', 'Visitor'),
    cue(1, 'engage'),
    cue(2, 'engage'),
    cue(4, 'alert'),
    cue(4, 'silence'),
    cue(4, 'engage'),
  ]
  const mix = compileSoundtrack(soundtrack(alarm, events))
  assert.deepEqual(
    mix.transitions.map((x) => x.output),
    [2, 4, 5, 6],
  )
  assert.deepEqual(value(mix.read(0.9)).gains, [1, 0, 0])
  assert.deepEqual(value(mix.read(3)).gains, [0, 1, 0])
  assert.deepEqual(value(mix.read(4)).gains, [1, 0, 0])
  assert.equal(value(mix.read(4)).output, 6)
  close(value(mix.read(5)).gains, [Math.SQRT1_2, Math.SQRT1_2, 0])
  assert.deepEqual(value(mix.read(6)).gains, [0, 1, 0])
  assert.equal(mix.duration, 6)
  events[2].time = 2.5
  assert.equal(mix.ir.outputs[2].time, 1)
})

test('a new route can reuse a stem name, and an edit keeps the nested source and previous paths', () => {
  const quiet = music(
    'Quiet',
    alarm,
    removeRoute('alert'),
    removeStem('siren'),
    replaceRoute(onOutput('engage', crossfade('battle', seconds(0.5)))),
    onOutput('battle', crossfade('ambient', seconds(0.1))),
  )
  const plan = compileMusic(quiet)
  assert.deepEqual(
    plan.stems.map((s) => s.id),
    ['ambient', 'battle'],
  )
  assert.deepEqual(
    plan.routes.map((r) => r.id),
    ['engage', 'clear', 'silence', 'battle'],
  )
  assert.deepEqual(plan.routes[0].source, ['parts', 3, 'route'])
  assert.deepEqual(plan.steps.at(-2)?.previous, ['parts', 0, 'parts', 0, 'parts', 2])
  assert.equal(Object.isFrozen(plan.steps[0].source), true)
  const edited = compileSoundtrack(soundtrack(quiet, cue(0, 'engage', 'Visitor')))
  assert.deepEqual(value(edited.read(0.5)).gains, [0, 1])
  assert.equal(compileMusic(combat).routes[0].duration, 2)
  assert.deepEqual(
    musicResult('Calm', ok(stem('harp')), [stem('lyre')]),
    ok(music('Calm', stem('harp'), stem('lyre'))),
  )
})

test('a branch trims future transitions without changing the old fade or replaying outputs', () => {
  const original = compileSoundtrack(soundtrack(combat, cue(0.5, 'engage'), cue(2, 'clear')))
  const edited = value(original.branch(1, ok(cue(1.25, 'clear'))))
  assert.deepEqual(
    edited.ir.outputs.map((o) => o.time),
    [0.5, 1.25],
  )
  for (const t of [1, 1.25, 2, 7, 0]) {
    if (t <= 1.25) assert.deepEqual(value(original.read(t)).gains, value(edited.read(t)).gains)
    assert.deepEqual(edited.read(t), compileSoundtrack(edited.ir).read(t))
  }
  assert.notDeepEqual(original.read(3), edited.read(3))
  assert.equal(value(original.branch(2)), original)
  fault(original.branch(1, cue(0.99, 'alert')), 'music.past', ['outputs', 1, 'time'])
  const lost = err(issue('audio.unavailable', { cause: issue('device.closed') }))
  assert.deepEqual(original.branch(1, lost), lost)
  assert.deepEqual(musicResult('Empty', lost), lost)
  assert.deepEqual(soundtrackResult(combat, lost), lost)
  assert.deepEqual(
    original.ir.outputs.map((o) => o.time),
    [0.5, 2],
  )
})

test('invalid timing, unknown stems, ambiguous routes and accessors are errors at the input path', () => {
  const bad = music('Bad', alarm, removeStem('battle'))
  fault(compileMusicResult(bad), 'music.target', ['parts', 0, 'parts', 0, 'parts', 2, 'fade', 'target'])
  fault(compileMusicResult(music('Void')), 'music.empty', ['parts'])
  fault(compileMusicResult(music('Repeat', alarm, stem('siren'))), 'music.duplicate', ['parts', 1, 'id'])
  fault(compileMusicResult(music('Repeat', alarm, removeRoute('siren'))), 'music.unknown', [
    'parts',
    1,
    'id',
  ])
  fault(
    compileMusicResult(music('Repeat', alarm, onOutput('engage', crossfade('battle', seconds(1))))),
    'music.duplicate',
    ['parts', 1, 'id'],
  )
  fault(
    compileMusicResult(music('Fine', alarm, onOutput('short', crossfade('battle', seconds(0.0000005))))),
    'music.precision',
    ['parts', 1, 'fade', 'duration'],
  )
  fault(compileSoundtrackResult(soundtrack(alarm, cue(1, 'engage'), cue(0.5, 'alert'))), 'music.order', [
    'outputs',
    1,
    'time',
  ])
  fault(compileSoundtrackResult(soundtrack(alarm, cue(0.00000025, 'alert'))), 'music.precision', [
    'outputs',
    0,
    'time',
  ])
  fault(compileSoundtrackResult(soundtrack(bad)), 'music.target', [
    'music',
    'parts',
    0,
    'parts',
    0,
    'parts',
    2,
    'fade',
    'target',
  ])
  fault(compileSoundtrack(soundtrack(combat)).read(NaN), 'music.time', ['time'])
  let calls = 0
  const risky = Object.defineProperty(cue(1, 'alert'), 'name', {
    get() {
      calls++
      return 'alert'
    },
  })
  fault(compileSoundtrackResult(soundtrack(combat, risky)), 'declaration.value', ['outputs', 0, 'name'])
  assert.equal(calls, 0)
  const long = compileSoundtrack(soundtrack(alarm, cue(86400, 'engage')))
  close(value(long.read(86401)).gains, [Math.SQRT1_2, Math.SQRT1_2, 0])
})
