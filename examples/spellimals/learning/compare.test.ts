import test from 'node:test'
import assert from 'node:assert/strict'
import { draft } from './draft'
import { compare } from './compare'
import { replay, simulate, verdict } from '../journey'

test('Only the first action is forced and both paths replay independently', async () => {
  const sample = await compare(47341, async () => 0)
  assert.ok(sample)
  assert.equal(sample.round, 1)
  assert.equal(sample.common.turns.length, 0)
  assert.deepEqual([sample.auto.action, sample.alternative.action], [8, 0])
  assert.deepEqual(
    sample.auto.outcomes.map((r) => r.frame),
    [1413, 1778, 1953, 1754],
  )
  assert.deepEqual(
    sample.alternative.outcomes.map((r) => r.frame),
    [1126, 2100, 2100, 2100],
  )
  for (const branch of [sample.auto, sample.alternative]) {
    const final = replay(branch.log)
    assert.deepEqual(verdict(simulate(final)), branch.verdict)
    assert.deepEqual(final.party, branch.party)
  }
})

test('Identical policies stop at four choices. A later fork preserves all earlier turns.', async () => {
  const calls: number[] = []
  assert.equal(
    await compare(47341, async (g) => {
      calls.push(g.round)
      return draft(g).auto
    }),
    null,
  )
  assert.deepEqual(calls, [1, 2, 3, 4])
  const last = await compare(47341, async (g) => (g.round === 4 ? 8 : draft(g).auto))
  assert.ok(last)
  assert.equal(last.round, 4)
  assert.equal(last.common.turns.length, 3)
  for (const branch of [last.auto, last.alternative])
    assert.deepEqual(branch.log.turns.slice(0, 3), last.common.turns)
  await assert.rejects(
    compare(47341, async () => 1),
    /Invalid action/,
  )
})
