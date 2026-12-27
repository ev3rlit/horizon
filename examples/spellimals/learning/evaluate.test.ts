import assert from 'node:assert/strict'
import test from 'node:test'
import { compareScores } from './evaluate'

// Synthetic outcomes only. No holdout game or learner is invoked.
const seeds = Array.from({ length: 64 }, (_, i) => i)
const models = [71, 72, 73]
function rows(wins: number, offset = 0) {
  return seeds.map((seed) => {
    const won = (seed + 64 - offset) % 64 < wins
    return {
      seed,
      slot: (['A', 'B', 'C', 'D'] as const)[seed % 4],
      episode: 1 + Math.floor(seed / 4),
      outcome: won ? ('dawn' as const) : ('draw' as const),
      reward: [0, 0.1, -0.1, won ? 1 : 0],
      actions: [offset, 0, 1, 2],
    }
  })
}
function sample() {
  return models.flatMap((modelSeed, i) =>
    (['before', 'after'] as const).map((stage) => ({
      modelSeed,
      stage,
      bundleId: modelSeed + stage,
      task: 'synthetic',
      purpose: 'check' as const,
      specSha256: 'fixture',
      journeys: stage === 'before' ? rows([32, 28, 32][i]) : rows([36, 34, 35][i], 4).reverse(),
    })),
  )
}
test('P5-C compare gains and losses per seed, with draws retained in the denominator', () => {
  const report = compareScores(rows(30), sample(), seeds, models)
  assert.equal(report.auto.rate, 30 / 64)
  assert.equal(report.qualified, 2)
  const [a, b, c] = report.comparisons
  assert.deepEqual(a.vsBefore.lost, [0, 1, 2, 3])
  assert.equal(a.vsBefore.gained.length, 8)
  assert.equal(a.vsBefore.delta, 4)
  assert.equal(b.vsAuto.delta, 4)
  assert.equal(c.vsBefore.delta, 3)
  assert.equal(c.qualified, false)
})
test('P5-C missing, repeated, partial or unresolved records can never increase the win count', () => {
  for (const error of ['missing', 'duplicate', 'repeat', 'unresolved', 'incomplete', 'manual']) {
    const input = sample(),
      games = input[0].journeys
    if (error === 'missing') games.pop()
    if (error === 'duplicate') games[0] = games[1]
    if (error === 'repeat') input[1] = input[0]
    if (error === 'unresolved') Object.assign(games[0], { outcome: 'unknown' })
    if (error === 'incomplete') games[0].actions.pop()
    if (error === 'manual') Object.assign(games[0], { manual: true })
    assert.throws(() => compareScores(rows(30), input, seeds, models), error)
  }
})
