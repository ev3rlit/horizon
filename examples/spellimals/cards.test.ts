import { wardCapacity, wardRank } from './grimoire'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  accepts,
  applyDraft,
  autoDraft,
  available,
  cards,
  company,
  offer,
  preview,
  recruit,
  requiresTarget,
  sides,
  type Decision,
} from './cards'
import { grow } from './gas'
import { nodeCount } from './spell'
import { openingSeed as seed } from './session'
import { illustration } from './plates'

test('every reward has a distinct illustration, including all motions and rule changes', () => {
  assert.equal(new Set(Array.from(cards.keys(), illustration)).size, cards.size)
})
test('target previews list only compatible locations and respect attribute caps without changing a spell', () => {
  const original = company(seed, 'dawn')
  const upgraded = applyDraft(seed, 1, 'dawn', original, {
    rerolls: 0,
    picks: [{ card: 'split', target: 0 }],
  })
  const animal = upgraded.units[0]
  assert.deepEqual(preview(animal, cards.get('ice')!), { kind: 'edit', nodes: [1] })
  assert.deepEqual(preview(animal, cards.get('split')!), { kind: 'edit', nodes: [0, 1] })
  assert.equal(preview(original.units[0], cards.get('ice')!), undefined)
  const veteran = { ...animal, stats: { ...animal.stats, haste: 8 } }
  assert.deepEqual(preview(veteran, cards.get('haste')!), {
    kind: 'stat',
    stat: 'haste',
    before: 8,
    after: 9,
  })
  assert.equal(veteran.stats.haste, 8)
  assert.deepEqual(original, company(seed, 'dawn'))
})

test('both companies use the same deterministic generation with independent identities and three unique starters', () => {
  const groups = sides.map((side) => company(seed, side))
  assert.notDeepEqual(groups[0].units, groups[1].units)
  for (const [i, side] of sides.entries()) {
    const team = groups[i]
    assert.deepEqual(team, company(seed, side))
    assert.notDeepEqual(team, company(seed + 1, side))
    assert.equal(team.units.length, 3)
    assert.equal(new Set(team.units.map((m) => m.spell[0].element)).size, 3)
    assert.equal(new Set(team.units.map((m) => m.spell[0].form)).size, 3)
    assert.equal(new Set(Array.from({ length: 50 }, (_, n) => recruit(seed, side, n, 2).name)).size, 50)
  }
})
test('the opening hand offers a recruit and compatible edits. Only the chosen recipient changes', () => {
  const team = company(seed, 'dawn')
  const proposals = offer(seed, 1, 'dawn', team)
  assert.deepEqual(
    proposals.map((c) => c.id),
    ['recruit', 'split', 'pact-grand'],
  )
  const hire = applyDraft(seed, 1, 'dawn', team, { rerolls: 0, picks: [{ card: 'recruit' }] })
  assert.deepEqual(hire.units[3], recruit(seed, 'dawn', 3, 1))
  assert.deepEqual(hire.units.slice(0, 3), team.units)
  const chosen = applyDraft(seed, 1, 'dawn', team, { rerolls: 0, picks: [{ card: 'split', target: 1 }] })
  assert.equal(nodeCount(chosen.units[1].spell), 2)
  assert.equal(chosen.units[1].spell[1].via?.card, 'split')
  assert.equal(chosen.units[0], team.units[0])
  assert.equal(chosen.units[2], team.units[2])
  assert.deepEqual(team, company(seed, 'dawn'))
})
test('rule changes apply to future hands, with independent offer, pick and reroll counts', () => {
  const base = company(seed, 'dawn')
  const doubled = applyDraft(seed, 3, 'dawn', base, { picks: [{ card: 'pick' }], rerolls: 0 })
  assert.equal(doubled.rules.cardPickCount, 2)
  assert.equal(doubled.rules.cardOfferCount, 3)
  const team = {
    ...doubled,
    rules: grow(doubled.rules, [
      { key: 'cardOfferCount', amount: 2 },
      { key: 'cardRerollCount', amount: 1 },
    ]),
  }
  const hand = offer(seed, 4, 'dawn', team, 1)
  assert.equal(hand.length, 5)
  assert.equal(new Set(hand.map((c) => c.id)).size, 5)
  assert.notDeepEqual(hand, offer(seed, 4, 'dawn', team, 0))
  assert.deepEqual(hand, offer(seed, 4, 'dawn', team, 1))
  assert.throws(() => offer(seed, 4, 'dawn', team, 2))
  const picks = hand
    .slice(0, 2)
    .map((c) =>
      requiresTarget(c) ? { card: c.id, target: team.units.find((m) => accepts(m, c))!.id } : { card: c.id },
    )
  assert.doesNotThrow(() => applyDraft(seed, 4, 'dawn', team, { picks, rerolls: 1 }))
  assert.throws(() => applyDraft(seed, 4, 'dawn', team, { picks: [picks[0]], rerolls: 1 }))
  assert.throws(() => applyDraft(seed, 4, 'dawn', team, { picks: [picks[0], picks[0]], rerolls: 1 }))
})
test('invalid card, stale offer, out-of-bounds unit, missing or gratuitous targets never mutate a roster', () => {
  const base = company(seed, 'dawn')
  for (const picks of [
    [],
    [{ card: 'bogus' }],
    [{ card: 'echo', target: 1 }],
    [{ card: 'split', target: 3 }],
    [{ card: 'gravity' }],
    [{ card: 'gravity', target: -1 }],
    [{ card: 'recruit', target: 1 }],
    [{ card: 'split', target: 0 }, { card: 'recruit' }],
  ])
    assert.throws(() => applyDraft(seed, 1, 'dawn', base, { picks, rerolls: 0 }))
  assert.throws(() => applyDraft(seed, 1, 'dawn', base, { picks: [{ card: 'recruit' }], rerolls: 1 }))
  assert.deepEqual(base, company(seed, 'dawn'))
  const team = { ...base, rules: grow(base.rules, [{ key: 'cardPickCount', amount: 1 }]) }
  const bad: Decision = { picks: [{ card: 'recruit' }, { card: 'split', target: 3 }], rerolls: 0 }
  assert.throws(() => applyDraft(seed, 1, 'dawn', team, bad))
  assert.deepEqual(team.units, base.units)
})
test('every offered edit is actionable through the full-size draft; cap, rule and target filters remain in force', () => {
  let team = company(seed, 'dawn')
  const seen = new Set<string>()
  for (let round = 1; round <= 180; round++) {
    const hand = offer(seed, round, 'dawn', team)
    assert.equal(hand.length, team.rules.cardOfferCount)
    assert.equal(new Set(hand.map((c) => c.id)).size, hand.length)
    for (const card of hand) {
      assert.ok(available(team, card))
      seen.add(card.id)
    }
    const choice = autoDraft(seed, round, 'dawn', team)
    assert.equal(choice.picks.length, team.rules.cardPickCount)
    team = applyDraft(seed, round, 'dawn', team, choice)
  }
  assert.equal(team.rules.cardOfferCount, 10)
  assert.equal(team.rules.cardPickCount, 4)
  assert.equal(seen.size, cards.size)
  const full = { ...team, units: Array.from({ length: 50 }, (_, i) => recruit(seed, 'dawn', i, 0)) }
  for (const card of ['offer', 'pick', 'recruit']) assert.ok(!available(full, cards.get(card)!))
  assert.ok(offer(seed, 1, 'dawn', full).every((c) => c.id !== 'recruit'))
  assert.equal(
    accepts({ ...full.units[0], stats: { ...full.units[0].stats, resist: 60 } }, cards.get('iron')!),
    false,
  )
})

test('three shield upgrades per animal, independent of initial form, triggers and round count', () => {
  let team = company(seed, 'dawn')
  const shield = cards.get('shield')!
  let round = 0
  for (const id of [2, 0, 1]) {
    for (let n = 1; n <= 3; n++) {
      do {
        round++
        assert.ok(round < 2000)
      } while (!offer(seed, round, 'dawn', team).includes(shield))
      if (id !== 2) {
        assert.throws(
          () => applyDraft(seed, round, 'dawn', team, { rerolls: 0, picks: [{ card: 'shield', target: 2 }] }),
          /Invalid target/,
        )
      }
      team = applyDraft(seed, round, 'dawn', team, { rerolls: 0, picks: [{ card: 'shield', target: id }] })
      const animal = team.units[id]
      assert.equal(wardRank(animal.spell), n)
      assert.equal(wardCapacity(animal.spell), 16 + n * 6)
      assert.equal(accepts(animal, shield), n < 3)
    }
  }
  assert.equal(available(team, shield), false)
  for (let i = 1; i <= 50; i++) {
    assert.ok(!offer(seed, round + i, 'dawn', team).includes(shield))
    assert.ok(!autoDraft(seed, round + i, 'dawn', team).picks.some((p) => p.card === 'shield'))
  }
  team.units.push(recruit(seed, 'dawn', 3, round))
  assert.equal(available(team, shield), true)
  assert.equal(wardCapacity(team.units[3].spell), 16)
})
