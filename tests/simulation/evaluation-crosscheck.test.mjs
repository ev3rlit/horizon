// The three recordings have different transport and checkpoint identities.
// Rebuild every game and count from the named seat, independent of Python's
// job order, score reducer and batch width.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { replayEvaluation } from '../../examples/training/replay.mjs'

const evidence = (path) =>
  JSON.parse(
    readFileSync(
      new URL('../../docs/measurements/simulation/' + path + '.json', import.meta.url),
      'utf8',
    ),
  )

function recount(games, frames) {
  const scores = {}
  let offset = 0
  for (const key of [
    'before/rule',
    'after/rule',
    'before/history',
    'after/history',
    'rule/device',
    'after/device',
  ]) {
    const [left, right] = key.split('/')
    const totals = { valid: 0 }
    for (const seed of [2147483719, 2147483720])
      for (const seat of ['blue', 'red']) {
        const other = seat === 'blue' ? 'red' : 'blue'
        const matches = games.filter((g) => g.seed === seed && g[seat] === left && g[other] === right)
        assert.equal(matches.length, 1, key)
        const [game] = matches
        const end = frames.get(game).at(-1)
        const result = end.reason === seat ? 'victory' : end.reason === other ? 'defeat' : end.reason
        totals[result] = (totals[result] ?? 0) + 1
        if (result !== 'limit') totals.valid++
        offset += game.trace.length
      }
    scores[key] = { ...totals, winRate: totals.valid ? (totals.victory ?? 0) / totals.valid : null }
  }
  assert.equal(offset, 1993)
  return scores
}

test('03, 04 and 05 held-out tapes agree on all 1,993 decisions and seat-swapped scores', () => {
  const { solo, recovered, batch } = evidence('05/verify')
  const training = evidence('05/train')
  assert.equal(training.substitutions, 0)
  assert.ok(training.maxActionWeightChange > 0)
  assert.deepEqual([solo.stepCalls, batch.stepCalls, recovered.queryCalls], [1993, 100, 1])
  let reference
  for (const phase of ['03', '04', '05']) {
    const report = evidence(phase + '/evaluation')
    assert.equal(report.history, report.before)
    assert.notEqual(report.before, report.after)
    if (phase === '05')
      for (const name of ['before', 'after']) assert.equal(report[name], training[name])
    assert.equal(report.substitutions, 0)
    assert.equal(report.games.length, 24)
    const frames = replayEvaluation(report, 1200).trace.map((row) => row.frame)
    assert.equal(frames.length, 1993)
    const byGame = new Map()
    let index = 0
    const hash = createHash('sha256')
    for (const game of report.games) {
      const tape = frames.slice(index, index + game.trace.length)
      byGame.set(game, tape)
      for (const frame of tape) {
        if (reference) assert.deepEqual(frame, reference[index], phase + ' decision index ' + index)
        hash.update(JSON.stringify(frame))
        index++
      }
    }
    reference ??= frames
    const digest = hash.digest('hex')
    const scores = recount(report.games, byGame)
    assert.deepEqual(scores, report.scores)
    for (const run of [solo, batch, recovered]) {
      assert.equal(digest, run.framesSha256)
      assert.deepEqual(scores, run.scores)
    }
  }
})
