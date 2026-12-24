import assert from 'node:assert/strict'
import test from 'node:test'
import { castCost, castIntervals, grow, openWorld, progression } from './gas'
import { recruit } from './cards'

const stats = { ...recruit(16, 'dawn', 0, 0).stats, haste: 1 }
test('a real Everlight grant spends mana, recharges and locks casting until its deadline', () => {
  const world = openWorld(16)
  try {
    const u = world.wizard(stats, 'dawn', 'fire')
    assert.equal(u.actor.readTagCount('Team.dawn'), 1)
    assert.equal(u.actor.readTagCount('Element.fire'), 1)
    assert.ok(u.ready())
    u.cast()
    assert.equal(u.actor.read('Mana'), stats.mana - castCost)
    assert.equal(u.actor.readTagCount('Rest'), 1)
    assert.ok(!u.ready())
    world.advance(29)
    assert.equal(u.actor.read('Mana'), stats.mana - castCost)
    world.advance(30)
    assert.equal(u.actor.read('Mana'), stats.mana - castCost + 3)
    world.advance(castIntervals[stats.haste] - 1)
    assert.ok(!u.ready())
    world.advance(castIntervals[stats.haste])
    assert.ok(u.ready())
    world.advance(300)
    assert.equal(u.actor.read('Mana'), stats.mana)
  } finally {
    world.dispose()
  }
})

test('guard absorbs before impact, healing respects max health and never revives the fallen', () => {
  const world = openWorld(0)
  try {
    const a = world.wizard(stats, 'dawn', 'light')
    const b = world.wizard(stats, 'dusk', 'wind')
    b.guard(50)
    assert.equal(b.actor.read('Barrier'), 45)
    assert.equal(a.strike(b.actor, 40, 0), 0)
    assert.equal(b.actor.read('Barrier'), 5)
    assert.equal(a.strike(b.actor, 15, 1), 10)
    assert.equal(b.actor.read('Barrier'), 0)
    assert.equal(a.heal(b.actor, 20), 10)
    assert.equal(a.strike(b.actor, 9000, 3), stats.health)
    assert.equal(a.heal(b.actor, 20), 0)
    assert.equal(b.actor.read('Health'), 0)
  } finally {
    world.dispose()
  }
})
test('timed tags refresh once, expire independently, and do not leak into a second compiled plan instance', () => {
  const a = openWorld(2),
    b = openWorld(2)
  try {
    const left = a.wizard(stats, 'dawn', 'bolt')
    const right = a.wizard(stats, 'dusk', 'ice')
    const mirror = b.wizard(stats, 'dusk', 'ice')
    left.mark(right.actor, 'State.Chill')
    left.mark(right.actor, 'State.Charge')
    left.mark(right.actor, 'State.Exposed')
    assert.equal(right.actor.read('Resist'), stats.resist - 18)
    a.advance(48)
    left.mark(right.actor, 'State.Chill')
    a.advance(108)
    assert.equal(right.actor.readTagCount('State.Charge'), 0)
    assert.equal(right.actor.readTagCount('State.Chill'), 1)
    assert.equal(right.actor.read('Pace'), stats.pace - 16)
    assert.equal(right.actor.read('Resist'), stats.resist - 18)
    assert.equal(mirror.actor.read('Pace'), stats.pace)
    assert.equal(mirror.actor.read('Resist'), stats.resist)
    a.advance(144)
    assert.equal(right.actor.readTagCount('State.Chill'), 0)
    assert.equal(right.actor.read('Pace'), stats.pace)
    assert.equal(right.actor.read('Resist'), stats.resist)
  } finally {
    a.dispose()
    b.dispose()
  }
})
test('choice attributes change independently and are clamped by GAS effects', () => {
  const rules = grow()
  assert.deepEqual(rules, { cardOfferCount: 3, cardPickCount: 1, cardRerollCount: 0, unitCapacity: 50 })
  const expanded = grow(rules, [
    { key: 'cardOfferCount', amount: 2 },
    { key: 'cardPickCount', amount: 1 },
  ])
  assert.deepEqual(expanded, { ...rules, cardOfferCount: 5, cardPickCount: 2 })
  const max = grow(expanded, [
    { key: 'cardOfferCount', amount: 9 },
    { key: 'cardPickCount', amount: 8 },
    { key: 'cardRerollCount', amount: 5 },
  ])
  for (const key of Object.keys(progression) as (keyof typeof progression)[])
    assert.equal(max[key], progression[key].max)
  assert.deepEqual(grow(), rules)
})
