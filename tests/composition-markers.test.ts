import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  compilePlayhead,
  compilePlayheadResult,
  marker,
  playhead,
  playheadResult,
  playWhen,
  pauseWhen,
  resumeWhen,
  seekWhen,
  stopWhen,
} from '../packages/engine/src/animation'
import { lastSimulationTick } from '../packages/engine/src/chrono/ticks'
import {
  after,
  at,
  atomic,
  chance,
  compileGame,
  component,
  cue,
  emit,
  entity,
  event,
  game,
  gameTick,
  increment,
  ok,
  onError,
  P,
  payload,
  recover,
  ref,
  reject,
  restoreGame,
  seconds,
  sequence,
  set,
  type Result,
} from '../packages/engine/src/composition'

function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
const boot = playWhen(at(seconds(0)))
const hand = playhead(
  'Lift',
  boot,
  pauseWhen(event('hold')),
  resumeWhen(event('go')),
  seekWhen(event('place'), payload()),
  stopWhen(event('halt')),
  playWhen(event('start')),
)
const ring = marker(seconds(0.5), emit('ring', gameTick()))
const lock = marker(seconds(0.8), emit('lock', gameTick()))
const lift = playhead(hand, lock, ring)

test('Marker compositions round-trip and lower to ordinary ECS deadlines, without host actions in the declaration', () => {
  assert.deepEqual(lift, playhead(playhead(hand, lock), ring))
  assert.deepEqual(take(playheadResult(ok(hand), [ok(lock), ring])), lift)
  assert.equal(Object.hasOwn(hand, 'markers'), false)
  const commands = [cue(seconds(0.25), 'hold'), cue(seconds(0.75), 'go')]
  for (const source of [
    lift,
    JSON.parse(JSON.stringify(lift)),
    parse(stringify(lift, { aliasDuplicateObjects: false })),
  ]) {
    const head = compilePlayhead(source)
    assert.ok(Object.isFrozen(head.ir.markers?.[0].effects))
    assert.deepEqual(
      head.entity.rules.slice(0, 2).map((r) => r.trigger.kind),
      ['deadline', 'deadline'],
    )
    const plan = compileGame(JSON.parse(JSON.stringify(game(head.entity))))
    for (const step of [undefined, 0.2, 0.017, 0.001]) {
      const frames = [...take(plan.replay({ through: 2, inputs: commands, step }))]
      assert.deepEqual(
        frames.flatMap((f) => f.outputs).map((o) => [o.name, o.value]),
        [
          ['ring', 1000000],
          ['lock', 1300000],
        ],
      )
    }
  }
})

test('A natural arrival precedes a scheduled pause and replay input at that instant. Same-time markers retain declaration order', () => {
  const head = compilePlayhead(
    playhead(
      'Lift',
      boot,
      pauseWhen(at(seconds(0.5))),
      resumeWhen(event('go')),
      ring,
      marker(seconds(0.5), emit('bell')),
      lock,
    ),
  )
  const frames = [
    ...take(compileGame(game(head.entity)).replay({ through: 1, inputs: [cue(seconds(0.5), 'go')] })),
  ]
  assert.deepEqual(
    frames.flatMap((f) => f.outputs).map((o) => [o.name, o.time]),
    [
      ['ring', 0.5],
      ['bell', 0.5],
      ['lock', 0.8],
    ],
  )
})

test('Scrubbing is silent even at the mark, moving backward re-arms, a failed seek preserves the pending instant', () => {
  const log: number[] = []
  const head = compilePlayhead(lift)
  const plan = compileGame(game(head.entity))
  const opts = { onEmit: (o: { value: number }) => log.push(o.value) }
  const run = plan.create(opts)
  run.advanceTo(0.1)
  run.send('place', 0.5)
  assert.equal(run.nextTick, 400000)
  run.advanceTo(0.2)
  run.send('place', 0.9)
  assert.equal(run.nextTick, null)
  run.send('place', 0.4)
  run.advanceTo(0.3)
  run.send('hold')
  assert.equal(run.nextTick, null)
  run.advanceTo(0.5)
  run.send('place', 0.49)
  run.send('go')
  assert.equal(run.nextTick, 510000)
  const saved = run.snapshot()
  problem(run.trySend('place', -1), 'time.duration')
  assert.deepEqual(run.snapshot(), saved)
  const next = restoreGame(JSON.parse(JSON.stringify(saved)), opts)
  next.advanceTo(0.51)
  const resumed = restoreGame(next.snapshot(), opts)
  resumed.advanceTo(0.6)
  resumed.send('halt')
  resumed.advanceTo(1)
  resumed.send('start')
  resumed.advanceTo(2)
  assert.deepEqual(log, [300000, 510000, 1500000, 1800000])
})

test('Markers can use transactional effects, error recovery and continuations. Stopping cannot revoke a previously emitted action', () => {
  const total = ref('Door', 'count')
  const use = marker(
    seconds(0.2),
    sequence(
      recover(
        atomic(sequence(increment(total, 9), reject('door.busy'))),
        onError('door.busy', increment(total, 2)),
      ),
      chance(P(1), emit('beep', total)),
      after(seconds(0.5), emit('late', gameTick())),
    ),
  )
  const head = compilePlayhead(playhead(hand, use))
  const log: number[] = []
  const plan = compileGame(game(entity('Door', component('count', 0)), head.entity))
  const run = plan.create({ onEmit: (o) => log.push(o.value) })
  run.advanceTo(0.2)
  assert.equal(run.read(total), 2)
  run.send('halt')
  const copy = plan.restore(run.snapshot(), { onEmit: (o) => log.push(o.value) })
  copy.advanceTo(0.7)
  assert.deepEqual(log, [2, 700000])
  assert.equal(copy.read(total), 2)
})

test('A rejected marker at a shared instant consumes only itself. Recovery and restoration preserve exact integer time', () => {
  const doc = playhead(
    'Film',
    playWhen(event('start')),
    marker(seconds(0.000001), reject('film.lost')),
    marker(seconds(0.000001), emit('flash', gameTick())),
    marker(seconds(0.000002), emit('after', gameTick())),
  )
  const head = compilePlayhead(doc)
  const plan = compileGame(game(head.entity))
  const run = plan.create()
  run.advanceToTick(lastSimulationTick - 2)
  run.send('start')
  const failure = problem(run.tryAdvanceToTick(lastSimulationTick), 'film.lost')
  assert.deepEqual(head.sourcePath(failure.path), ['markers', 0, 'effects', 0])
  assert.equal(failure.context.consumed, true)
  const log: number[] = []
  const restored = plan.restore(run.snapshot(), { onEmit: (o) => log.push(o.value) })
  restored.advanceToTick(lastSimulationTick)
  assert.deepEqual(log, [lastSimulationTick - 1, lastSimulationTick])
})

test('Invalid precision, zero and writes to the driving clock are reported at the original marker', () => {
  for (const [m, code, path] of [
    [marker(seconds(0.0000005), emit('bell')), 'animation.precision', ['at']],
    [marker(seconds(0), emit('bell')), 'animation.markerTime', ['at']],
    [marker(seconds(0.125), set('origin', 0)), 'animation.clockWrite', ['effects', 0, 'target']],
    [
      marker(
        seconds(0.125),
        recover(reject('bell.busy'), onError('bell.busy', set(ref('Lift', 'playing'), 0))),
      ),
      'animation.clockWrite',
      ['effects', 0, 'handlers', 0, 'effects', 0, 'target'],
    ],
  ] as const) {
    assert.deepEqual(problem(compilePlayheadResult(playhead(hand, m)), code).path, [
      'markers',
      0,
      ...path,
    ])
  }
  const scheduled = compilePlayhead(playhead(hand, ring, lock))
  const seek = scheduled.entity.rules.findIndex((r) => r.id?.startsWith('seek'))
  assert.deepEqual(
    scheduled.sourcePath(['entities', 0, 'rules', seek, 'effects', 0, 'value', 'args', 0]),
    ['controls', 3, 'seconds'],
  )
  const overflow = Array.from({ length: 123 }, () => ring)
  problem(compilePlayheadResult(playhead(hand, overflow)), 'animation.ruleLimit')
  const full = compilePlayhead(playhead(hand, overflow.slice(1)))
  assert.equal(compileGame(game(full.entity)).graph.rules.length, 128)
})

test('Playback with changes, snapshots and large jumps agrees with a BigInt interval-crossing oracle', () => {
  const points = [1n, 2n, 1700n, 23000n, 57000n, 57000n, 100000n, 900001n]
  const marks = points.map((p, i) => marker(seconds(Number(p) / 1e6), emit('mark' + i, gameTick())))
  const head = compilePlayhead(playhead(hand, marks))
  const plan = compileGame(game(head.entity))
  const actual: string[] = []
  const expected: string[] = []
  const observer = {
    onEmit: (o: { name: string; value: number }) => actual.push(o.name + '@' + o.value),
  }
  let run = plan.create(observer)
  let seed = 63
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  let now = 0n,
    position = 0n,
    playing = true
  for (let step = 0; step < 4096; step++) {
    const duration = BigInt(random() % 300000)
    if (playing) {
      points.forEach((point, i) => {
        if (position < point && point <= position + duration)
          expected.push('mark' + i + '@' + (now + point - position))
      })
      position += duration
    }
    now += duration
    run.advanceToTick(Number(now))
    const command = ['hold', 'go', 'place', 'halt', 'start', 'place', 'go'][random() % 7]
    const seek = BigInt(random() % 125000)
    if (command === 'place') position = seek
    if (command === 'start' || command === 'halt') position = 0n
    if (command === 'halt' || command === 'hold') playing = false
    if (command === 'go' || command === 'start') playing = true
    run.send(command, Number(seek) / 1e6)
    assert.equal(run.read(head.position), Number(position))
    if (step % 59 === 0) {
      const saved = run.snapshot()
      run.dispose()
      run = plan.restore(JSON.parse(JSON.stringify(saved)), observer)
    }
    assert.equal(actual.length, expected.length)
  }
  assert.deepEqual(actual, expected)
  assert.ok(actual.length > 3000)
})
