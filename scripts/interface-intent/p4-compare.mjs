import assert from 'node:assert/strict'
import { openPlannedScout } from '../../examples/interface-intent/planned-scout.ts'

/** Time the display changes only. The pending input replacement is an independent correctness control. */
export async function comparisonSample({ beforeSort, afterSort } = {}) {
  const scout = openPlannedScout()
  try {
    scout.replaceDamage([0])
    const review = scout.compare()
    assert.equal(review.selected, 'potion')
    const initial = scout.simulations()
    assert.equal(initial, 2)
    const rows = []
    let previous = initial
    beforeSort?.()
    for (let i = 1; i <= 8; i++) {
      const reverse = i % 2 === 1
      const shown = scout.sorted(reverse)
      const simulations = scout.simulations()
      if (i === 8) afterSort?.()
      const order = shown.map((row) => row.id)
      assert.deepEqual(order, reverse ? ['spell', 'potion'] : ['potion', 'spell'])
      assert.deepEqual(shown, reverse ? [...review.candidates].reverse() : review.candidates)
      rows.push({ order, simulations, delta: simulations - previous })
      previous = simulations
    }
    assert.ok(scout.approve())
    scout.replaceDamage([15])
    const result = await scout.apply()
    assert.equal(result, 'stale')
    const after = scout.sorted(false)
    assert.deepEqual(
      after.map((row) => row.hp),
      [65, 75],
    )
    const { hp, mana, potions } = scout.state()
    assert.deepEqual([hp, mana, potions], [50, 1, 1])
    const reevaluations = scout.simulations() - previous
    assert.equal(reevaluations, 2)
    return {
      initial,
      rows,
      sortSimulations: previous - initial,
      changedInput: { result, reevaluations, forecasts: after.map((row) => row.hp), hp, mana, potions },
    }
  } finally {
    scout.close()
  }
}
if (import.meta.main) console.log(JSON.stringify(await comparisonSample(), null, 2))
