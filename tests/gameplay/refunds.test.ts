import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGame } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  effect,
  gameplay,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'

const ok = <T>(result: Result<T>) => {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    assert.fail(JSON.stringify(result))
  return result.value
}
const module = AbilityRuntime.processor()
const plan = compileGame(
  gameplay({
    profiles: ['gas.bonus-then-base'],
    definitions: [
      attributeSet('Store', { id: 'Mana', base: 5, min: 0 }),
      contribution('Reserve', 'Mana', 10, { duration: 1 }),
      effect('Lock', { duration: 2, grantedTags: ['Cooldown.Gate'] }),
      cast(
        'Gate',
        {
          costs: [{ attribute: 'Mana', amount: 12 }],
          cooldown: 'Lock',
          spendPolicy: {
            kind: 'ResourceSpendPolicy',
            id: 'gas.bonus-then-base',
            version: 1,
            parameters: {},
          },
          compensation: {
            kind: 'CompensationPolicy',
            id: 'gas.restore-contributions',
            version: 1,
            parameters: { removeCooldown: true },
          },
        },
        { op: 'commit', key: 'Pay' },
      ),
    ],
    actors: [{ id: 'Mage', attributes: ['Store'], grants: ['Gate'] }],
  }),
  { processors: [module] },
)
const copy = (value: unknown) => JSON.parse(JSON.stringify(value))
function paid() {
  const run = plan.create(),
    a = run.processor(module).actor('Mage')
  ok(a.apply('Reserve'))
  const cast = ok(a.tryActivate(a.readGrants()[0]))
  const receipt = ok(a.getReceipt(cast, 'Pay'))
  assert.equal(receipt.costs[0].baseSpent, 2)
  assert.equal(receipt.contributionCosts[0].amount, 10)
  assert.equal(a.read('Mana'), 3)
  assert.equal(a.readTagCount('Cooldown'), 1)
  return { run, a, cast }
}
for (const elapsed of [0, 1, 2])
  test('restoring a paid and then refunded cast consumes each source once at t=' + elapsed, () => {
    const { run, cast } = paid()
    run.advanceTo(elapsed)
    const branch = plan.restore(copy(run.snapshot()))
    const b = branch.processor(module).actor('Mage')
    const receipt = ok(b.receiptHandle(cast.id, 'Pay'))
    const refund = ok(b.compensate(receipt, 'Pay', 'First'))
    assert.equal(refund.appliedBase.Mana, 2)
    assert.equal(refund.removedCooldown, elapsed < 2)
    assert.equal(refund.restoredContributions.length, elapsed === 0 ? 1 : 0)
    assert.equal(refund.unavailableContributions.length, elapsed === 0 ? 0 : 1)
    const next = plan.restore(copy(branch.snapshot()))
    const c = next.processor(module).actor('Mage')
    const live = ok(c.receiptHandle(cast.id, 'Pay'))
    assert.deepEqual(ok(c.compensate(live, 'Pay', 'First')), refund)
    const extra = ok(c.compensate(live, 'Pay', 'Again'))
    assert.equal(extra.appliedBase.Mana, 0)
    assert.equal(extra.restoredContributions.length + extra.unavailableContributions.length, 0)
    assert.equal(c.read('Mana'), elapsed === 0 ? 15 : 5)
    next.advanceTo(3)
    assert.equal(c.read('Mana'), 5)
    assert.equal(c.readTagCount('Cooldown'), 0)
    for (const s of [run, branch, next]) s.dispose()
  })
for (const problem of [
  'duplicate parts',
  'duplicate cost',
  'duplicate debit',
  'base index',
  'bonus index',
  'cooldown index',
  'base amount',
  'bonus amount',
  'different payment',
])
  test('cold restore cannot reopen credit · ' + problem, () => {
    const { run, a, cast } = paid()
    ok(a.compensate(cast, 'Pay', 'PaidBack'))
    const saved = copy(run.snapshot()),
      actor = saved.processors[0].state.actors[0]
    const payment = actor.receipts[0]
    const refund = actor.compensations[0][1]
    switch (problem) {
      case 'duplicate parts':
        payment.parts = ['Cost', 'Cost']
        break
      case 'duplicate cost':
        payment.costs.push(copy(payment.costs[0]))
        break
      case 'duplicate debit':
        payment.contributionCosts.push(copy(payment.contributionCosts[0]))
        break
      case 'base index':
        actor.refundedBase = []
        break
      case 'bonus index':
        actor.refundedContributions = []
        break
      case 'cooldown index':
        actor.refundedCooldown = ['99:Missing']
        break
      case 'base amount':
        refund.requestedBase.Mana = 12
        break
      case 'bonus amount':
        refund.restoredContributions[0].amount = 11
        break
      case 'different payment':
        actor.compensations[0][0] = '999:Pay:PaidBack'
        break
    }
    assert.equal(run.rollback(saved).ok, false)
    assert.equal(a.read('Mana'), 15)
    run.dispose()
  })
