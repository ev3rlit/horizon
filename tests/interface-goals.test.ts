import assert from 'node:assert/strict'
import test from 'node:test'
import { judgeGoal, combineVerdicts, type GoalSample } from '../packages/engine/src/interface/goals'
import { compileScout } from '../examples/interface-intent/scout.js'

function rows<T>(alphabet: readonly T[]) {
  return alphabet.flatMap((a) => alphabet.flatMap((b) => alphabet.map((c) => [a, b, c])))
}

test('P1-C · compare all 108 partial reach / maintain histories with their possible completions', () => {
  let checked = 0
  const full = rows([true, false])
  for (const mode of ['reach', 'maintain'] as const) {
    for (const seen of rows([true, false, null])) {
      const completions = full.filter((row) => seen.every((v, i) => v === null || v === row[i]))
      for (const closed of [false, true]) {
        const candidates = closed
          ? completions
          : completions.flatMap((row) => [
              [...row, true],
              [...row, false],
            ])
        const results = new Set(
          candidates.map((row) => (mode === 'reach' ? row.some(Boolean) : row.every(Boolean))),
        )
        const expected =
          results.size === 1 ? (results.has(true) ? 'met' : 'missed') : closed ? 'unknown' : 'pending'
        const history = seen.map((condition, commit) => ({ condition, commit, timeUs: 0 }))
        assert.equal(
          judgeGoal(mode, history, 1_000_000, closed),
          expected,
          JSON.stringify({ mode, seen, closed }),
        )
        checked++
      }
    }
  }
  assert.equal(checked, 108)
})

test('P1-C · compare 108 owner verdicts against all completions of partial scout histories', () => {
  let checked = 0
  const full = rows([true, false])
  const below = compileScout({ initial: 60 })
  const reached = compileScout({ initial: 80 })
  for (const seen of rows([true, false, null])) {
    // Run all three boundaries on one clock, dropping evidence only after observation.
    const scout = (seen[0] ? reached : below).open('history')
    let history: GoalSample[]
    try {
      for (const next of seen.slice(1)) {
        scout.change((next ? 80 : 60) - scout.port.observe().values.hp)
      }
      history = scout.history.map((sample, i) =>
        seen[i] === null ? { ...sample, condition: null } : sample,
      )
      assert.deepEqual(
        history.map((sample) => sample.condition),
        seen,
      )
    } finally {
      scout.close()
    }
    const completions = full.filter((row) => seen.every((v, i) => v === null || v === row[i]))
    for (const mode of ['reach', 'maintain'] as const) {
      for (const closed of [false, true]) {
        const candidates = closed
          ? completions
          : completions.flatMap((row) => [
              [...row, true],
              [...row, false],
            ])
        const results = new Set(
          candidates.map((row) => (mode === 'reach' ? row.some(Boolean) : row.every(Boolean))),
        )
        const expected =
          results.size === 1 ? (results.has(true) ? 'met' : 'missed') : closed ? 'unknown' : 'pending'
        assert.equal(
          judgeGoal(mode, history, 1_000_000, closed),
          expected,
          JSON.stringify({ mode, seen, closed }),
        )
        checked++
      }
    }
  }
  assert.equal(checked, 108)
})

test('P1-A/C · close only after every commit at the deadline, with explicit or missing boundaries', () => {
  const history: GoalSample[] = [
    { timeUs: 0, commit: 4, condition: false },
    { timeUs: 10, commit: 5, condition: true },
    { timeUs: 10, commit: 6, condition: false },
    { timeUs: 11, commit: 7, condition: true },
  ]
  assert.equal(judgeGoal('reach', history, 9, true), 'missed')
  assert.equal(judgeGoal('reach', history, 10, true), 'met')
  assert.equal(judgeGoal('at', history, 10, false), 'pending')
  assert.equal(judgeGoal('at', history, 10, true), 'missed')
  assert.equal(judgeGoal('reach', [history[0], history[2]], 10, true), 'unknown')
  assert.equal(judgeGoal('at', [history[0], history[2]], 10, true), 'missed')
  assert.equal(judgeGoal('at', [history[0], history[3]], 10, true), 'unknown')
  assert.equal(judgeGoal('maintain', [], 10, true), 'unknown')
  assert.equal(judgeGoal('maintain', [history[1]], 10, true), 'unknown')
  assert.throws(() => judgeGoal('at', history, -1, true), /throughUs/)
  assert.throws(() => judgeGoal('at', [history[0], history[0]], 10, true), /samples.1.commit/)
  assert.throws(
    () => judgeGoal('at', [history[1], { ...history[2], timeUs: 1 }], 10, true),
    /samples.1.timeUs/,
  )
})

test('P0-A · a witness from another source, generation or time axis cannot close this goal', () => {
  const start = {
    run: 'north',
    generation: 4,
    target: 'Rover',
    clock: 'local',
    goal: 'arrive',
    version: 1,
    timeUs: 0,
    commit: 0,
    condition: false,
  }
  for (const [key, value] of Object.entries({
    run: 'south',
    generation: 5,
    clock: 'wall',
    goal: 'depart',
    version: 2,
    target: 'Guest',
  })) {
    const other = { ...start, [key]: value, commit: 1, condition: true }
    assert.throws(() => judgeGoal('reach', [start, other], 10, true), new RegExp('samples.1.' + key))
  }
})

test('P1-I · a proven violation dominates missing evidence, success requires every constraint', () => {
  assert.equal(combineVerdicts(['met', 'missed', 'unknown']), 'missed')
  assert.equal(combineVerdicts(['met', 'unknown', 'pending']), 'pending')
  assert.equal(combineVerdicts(['met', 'unknown']), 'unknown')
  assert.equal(combineVerdicts(['met', 'met']), 'met')
  assert.equal(combineVerdicts([]), 'unknown')
})

test('P1-C · invalid identities and malformed entries cannot be used as goal evidence', () => {
  const first = { timeUs: 0, commit: 0, goal: 'health', version: 1, condition: true }
  const gap = { timeUs: 0, commit: 1, condition: null }
  assert.equal(judgeGoal('maintain', [first, gap], 0, true), 'unknown')
  assert.throws(
    () => judgeGoal('maintain', [first, { ...gap, goal: 'mana', version: 1 }], 0, true),
    /samples.1.goal/,
  )
  for (const [key, value] of Object.entries({ clock: '', version: 0, generation: -1, revision: 0.5 })) {
    assert.throws(
      () => judgeGoal('reach', [{ ...first, [key]: value }], 0, true),
      new RegExp('samples.0.' + key),
    )
  }
  assert.throws(() => judgeGoal('at', JSON.parse('[null]'), 0, true), /samples.0/)
})
