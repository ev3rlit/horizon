import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectAbility, type AbilitySystem } from 'everlight-engine/gameplay'
import {
  combat,
  plan,
  Muster,
  Harvest,
  Orchard,
  Rally,
  Wind,
  Shot,
  reserve,
  ranks,
  levy,
} from './company'

const grant = (owner: AbilitySystem, id: string) => owner.readGrants({ definition: id })[0]
test('two roads feed the treasury independently, and only a paid order locks recruitment', () => {
  const run = plan.create()
  const fort = run.processor(combat).actor('blue')
  const hire = () => fort.tryActivate(grant(fort, Muster.archer.id)).status
  assert.equal(fort.apply(Orchard.id).status, 'Succeeded')
  for (const effect of Object.values(Harvest)) assert.equal(fort.apply(effect.id).status, 'Succeeded')
  assert.equal(hire(), 'Succeeded')
  assert.equal(hire(), 'Rejected')
  assert.equal(fort.read('Acorn'), 4)
  run.advanceTo(levy)
  assert.equal(hire(), 'Succeeded')
  run.advanceTo(2)
  assert.equal(hire(), 'Rejected')
  assert.equal(fort.readTagCount('Cooldown.Muster'), 0)
  assert.equal(fort.removeEffects({ definition: Harvest.right.id }).status, 'Succeeded')
  run.advanceTo(8)
  assert.equal(fort.read('Acorn'), 7)
  run.advanceTo(80)
  assert.equal(fort.read('Acorn'), reserve)
  run.dispose()
})

test('a saved signal leaves three seconds of tailwind and an independent longer cooldown', () => {
  const run = plan.create()
  const api = run.processor(combat),
    fort = api.actor('blue')
  const created = api.createSystem(['Company.bear'])
  assert.ok(created.status === 'Succeeded')
  const bear = created.value
  assert.equal(fort.tryActivate(grant(fort, Rally.id)).status, 'Succeeded')
  assert.equal(bear.apply(Wind.id, { source: fort }).status, 'Succeeded')
  assert.equal(inspectAbility(plan.ir, { kind: 'Ability', id: Shot.archer.id }).root, 'Impact')
  run.advanceTo(1)
  const restored = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  for (const world of [run, restored]) {
    const source = world.processor(combat).actor('blue'),
      unit = world.processor(combat).resolveSystem(bear.id)!
    assert.equal(unit.read('Power'), ranks.bear.power + 4)
    world.advanceTo(3)
    assert.equal(unit.read('Power'), ranks.bear.power)
    assert.equal(source.readTagCount('Cooldown.Rally'), 1)
    world.advanceTo(18)
    assert.equal(source.readTagCount('Cooldown.Rally'), 0)
    world.dispose()
  }
})
