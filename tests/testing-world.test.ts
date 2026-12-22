import test from 'node:test'
import assert from 'node:assert/strict'
import {
  between,
  component,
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
} from '../src/engine/composition'
import { expectAt, invariant, runTests, suite, worldTest } from '../src/engine/testing'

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
