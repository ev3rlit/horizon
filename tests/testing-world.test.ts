import test from 'node:test'
import assert from 'node:assert/strict'
import {
  between,
  component,
  compileGame,
  cue,
  entity,
  equals,
  event,
  game,
  increment,
  payload,
  ref,
  seconds,
  verifyReplay,
  when,
} from '../packages/engine/src/composition'
import {
  expectAfter,
  expectAt,
  invariant,
  runTests,
  suite,
  worldTest,
} from '../packages/engine/src/testing'

const hp = ref('Player', 'hp')
const battle = game(
  entity('Player', component('hp', 100), when(event('hit'), increment('hp', payload()))),
)
const bounded = invariant(between(hp, 0, 100))
const hit = (delta: number) =>
  worldTest(
    'hit',
    battle,
    {
      through: 1,
      seed: 12345,
      inputs: [cue(seconds(0.5), 'hit', delta)],
    },
    bounded,
    expectAt(seconds(0.5), equals(hp, 70)),
  )
const rest = worldTest('rest', battle, { through: 1 }, bounded, expectAt(seconds(1), equals(hp, 100)))

test('B1: a reproducibly wrong hit passes the invariant but fails the independent expectation', () => {
  const wrong = hit(-20)
  assert.equal(verifyReplay(battle, wrong.recording).ok, true)
  const report = runTests(suite(wrong, rest))
  assert.equal(report.passed, false)
  assert.deepEqual(
    report.cases.map((row) => [row.id, row.status]),
    [
      ['hit', 'failed'],
      ['rest', 'passed'],
    ],
  )
  const [row] = report.cases
  assert.equal(row.checks, 4)
  assert.equal(row.failures.length, 1)
  const [failure] = row.failures
  assert.equal(row.seed, 12345)
  assert.equal(failure.code, 'test.mismatch')
  assert.deepEqual(failure.path, ['tests', 0, 'checks', 1])
  assert.equal(failure.tick, 500000)
  assert.equal(failure.cursor, 1)
  assert.equal(failure.target, 'Player.hp')
  assert.equal(failure.expected, 70)
  assert.equal(failure.actual, 80)
  const good = runTests(suite(hit(-30), rest))
  assert.equal(good.passed, true)
  assert.deepEqual(
    good.cases.map((row) => row.trace.map((frame) => frame.values['Player.hp'])),
    [
      [100, 70, 70],
      [100, 100],
    ],
  )
})

test('B2: an invalid intermediate value cannot hide behind recovery in the same tick', () => {
  const recovery = worldTest(
    'recovered',
    battle,
    {
      through: 1,
      inputs: [cue(seconds(0.5), 'hit', -130), cue(seconds(0.5), 'hit', 80)],
    },
    bounded,
    expectAt(seconds(0.5), equals(hp, 50)),
    expectAt(seconds(1), equals(hp, 50)),
  )
  const report = runTests(suite(recovery))
  assert.equal(report.passed, false)
  const [row] = report.cases
  assert.equal(row.failures.length, 1)
  assert.equal(row.failures[0].tick, 500000)
  assert.equal(row.failures[0].cursor, 1)
  assert.deepEqual(row.failures[0].path, ['tests', 0, 'checks', 0])
  assert.equal(row.failures[0].target, 'Player.hp')
  assert.equal(row.failures[0].expected, '[0, 100]')
  assert.equal(row.failures[0].actual, -30)
  assert.deepEqual(
    row.trace.map((f) => [f.tick, f.cursor, f.before?.['Player.hp'], f.values['Player.hp']]),
    [
      [0, 0, undefined, 100],
      [500000, 1, 100, -30],
      [500000, 2, -30, 50],
      [1000000, 2, undefined, 50],
    ],
  )
})

test('B2: input contracts select a command while time contracts see the settled tick', () => {
  const inputs = [cue(seconds(0), 'hit', -50), cue(seconds(0), 'hit', 25)]
  const spec = worldTest(
    'pair',
    battle,
    { through: 0, inputs },
    expectAfter(0, equals(hp, 50)),
    expectAfter(1, equals(hp, 75)),
    expectAt(seconds(0), equals(hp, 75)),
  )
  const [row] = runTests(suite(spec)).cases
  assert.equal(row.status, 'passed')
  assert.equal(row.checks, 3)
  assert.deepEqual(
    row.trace.map((f) => f.cursor),
    [1, 2],
  )
})

test('B2: input sampling preserves replay publication batches and expires on rollback', () => {
  const plan = compileGame(battle)
  const inputs = [cue(seconds(0.1), 'hit', -50), cue(seconds(0.1), 'hit', 25)]
  const observed = plan.prepare({ inputs })
  const control = plan.prepare({ inputs })
  const first = observed.snapshot()
  const updates: number[] = [],
    expected: number[] = []
  observed.subscribe(hp, (n) => updates.push(n))
  control.subscribe(hp, (n) => expected.push(n))
  const advance = observed.inputSampler([hp])
  const captured = advance(100000)
  assert.equal(captured.result.ok, true)
  assert.deepEqual(
    captured.samples.map((s) => s.values['Player.hp']),
    [50, 75],
  )
  control.advanceToTick(100000)
  assert.deepEqual(updates, expected)
  assert.deepEqual(expected, [75])
  assert.deepEqual(observed.snapshot(), control.snapshot())
  assert.equal(observed.rollback(first).ok, true)
  assert.equal(advance(100000).result.ok, false)
  assert.deepEqual(observed.snapshot(), first)
  observed.dispose()
  control.dispose()
})
