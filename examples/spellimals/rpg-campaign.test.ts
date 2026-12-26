import assert from 'node:assert/strict'
import test from 'node:test'
import { parsePhase, playCampaign } from './rpg-check'

test('The standalone check requires an explicit known cumulative phase', () => {
  for (const args of [[], ['P7'], ['P1', 'P2'], ['p2'], ['P0-extra']])
    assert.throws(() => parsePhase(args))
  for (let p = 0; p <= 6; p++) assert.equal(parsePhase(['P' + p]), p)
})
for (const route of ['direct', 'complete'] as const) {
  test('Q01 through Q11 with saves and real combat: ' + route, async () => {
    const result = await playCampaign(5, route)
    assert.deepEqual([result.reports, result.level, result.members, result.ending], [11, 12, 7, 'home'])
    assert.deepEqual(
      [result.silver.at(-1), result.purchases, result.stories],
      route === 'direct' ? [250, 0, 0] : [60, 5, 7],
    )
    for (const battle of ['mill', 'R1', 'R2', 'R3', 'R4', 'R5']) assert.ok(result.frames[battle] > 0)
  })
}
