import assert from 'node:assert/strict'
import test from 'node:test'
import { battle, combatRules, type Battle } from './battle'
import { applyDraft, offer, sides, type Animal } from './cards'
import { hz, openWorld } from './gas'
import { casting, contracts, skills, wardCapacity, type Pact, type Skill } from './grimoire'
import { start } from './journey'
import { openingSeed } from './session'
import { define, compose, stream } from './spell'

function sandbox(options: Partial<Animal> = {}, opponent: Partial<Animal> = {}, size = 1) {
  const { party } = start(1)
  for (const side of sides) {
    party[side].units = party[side].units.slice(0, size).map((m, i) => ({
      ...m,
      stats: { ...m.stats, power: 14, health: 500, mana: 90, resist: 0, pace: 0 },
      spell: define('beam', 'wind'),
      skill: 'morph',
      passive: 'battery',
      ...(i === 0 ? (side === 'dawn' ? options : opponent) : {}),
    }))
  }
  const f = battle(52, 1, party)
  for (const u of f.fighters) {
    u.skillReady = 9999
    u.first = 9999
  }
  return f
}
function until(b: Battle, tick: number) {
  while (b.frame < tick) assert.ok(b.tick())
}

test('GAS consumes extra barriers, personal ward, then health and never overheals a ward', () => {
  const world = openWorld(9)
  try {
    const attrs = start(3).party.dawn.units[0].stats
    const a = world.enlist(attrs, 'dawn', 'ice')
    const v = world.enlist(attrs, 'dusk', 'fire', 'normal', undefined, 16)
    v.guard(5)
    assert.equal(a.strike(v.actor, 10, 0), 0)
    assert.equal(v.actor.read('Barrier'), 0)
    assert.equal(v.actor.read('Ward'), 11)
    assert.equal(a.strike(v.actor, 15, 0), 4)
    assert.equal(v.actor.read('Ward'), 0)
    v.ward(200)
    assert.equal(v.actor.read('Ward'), 16)
    assert.equal(v.actor.read('Health'), attrs.health - 4)
    assert.equal(wardCapacity(define('shield', 'ice')), 16)
  } finally {
    world.dispose()
  }
})
test('absorbed damage restarts the quiet window, and natural regeneration is finite', () => {
  const b = sandbox()
  try {
    const a = b.teams.dawn[0],
      v = b.teams.dusk[0]
    a.release = 60
    until(b, 60)
    assert.equal(v.body.actor.read('Ward'), 0)
    assert.equal(v.shattered, 60)
    assert.equal(v.blocked, 16)
    until(b, 299)
    assert.equal(v.recharged, 0)
    until(b, 300)
    assert.equal(v.recharged, 3)
    until(b, 600)
    assert.equal(v.recharged, 16)
    a.release = 601
    until(b, 1200)
    assert.equal(v.body.actor.read('Ward'), 0)
    assert.equal(v.blocked, 32)
  } finally {
    b.dispose()
  }
})
test('on-break passives recharge and retaliate once, without an infinite shield loop', () => {
  const b = sandbox({ passive: 'shatter' }, { passive: 'recharge' })
  try {
    const a = b.teams.dawn[0],
      v = b.teams.dusk[0]
    a.release = v.release = 1
    until(b, 1)
    assert.equal(v.meters.at(-1)!.activations, 1)
    assert.equal(a.meters.at(-1)!.activations, 1)
    assert.equal(v.body.actor.read('Ward'), 0)
    assert.equal(v.warded, 12)
    assert.ok(v.hp < v.maxHp)
  } finally {
    b.dispose()
  }
})
test('a dome support sends its basic to an ally and converts excess ward to a barrier', () => {
  const b = sandbox({ skill: 'dome', spell: define('projectile', 'ice') }, {}, 2)
  try {
    const [animal, ally] = b.teams.dawn
    ally.body.ward(-10)
    animal.release = 5
    until(b, 5)
    assert.equal(animal.attacks, 1)
    assert.equal(b.missiles.length, 0)
    assert.equal(ally.body.actor.read('Ward'), 16)
    assert.equal(ally.body.actor.read('Barrier'), 4)
    assert.equal(animal.warded, 14)
    animal.first = animal.skillReady = 6
    until(b, 80)
    assert.equal(animal.meters.at(-2)!.activations, 1)
    assert.ok(ally.body.actor.read('Barrier') > 4)
  } finally {
    b.dispose()
  }
})
test('long rituals draw guardian protection, and an enemy counter can interrupt before impact', () => {
  const b = sandbox({ skill: 'meteor' }, { passive: 'counter' }, 2)
  try {
    const [caster, guardian] = b.teams.dawn
    guardian.animal.passive = 'guardian'
    caster.first = caster.skillReady = 1
    until(b, 1)
    assert.equal(caster.skillEnd, 481)
    assert.equal(caster.body.actor.read('Barrier'), 24)
    assert.equal(caster.body.actor.read('Mana'), 66)
    until(b, 31)
    assert.equal(caster.interrupted, 1)
    assert.equal(caster.skillEnd, 0)
    assert.equal(caster.meters.at(-2)!.activations, 0)
  } finally {
    b.dispose()
  }
})
test('every skill has a legal automatic activation and an independent cooldown', () => {
  for (const skill of Object.keys(skills) as Skill[]) {
    const b = sandbox({ skill }, {}, 2)
    try {
      const [u, v] = b.teams.dawn
      u.first = u.skillReady = 1
      v.body.life((v.hp -= 100))
      until(b, 1)
      assert.ok(u.skillEnd > 1, skill)
      const end = u.skillEnd
      until(b, end)
      assert.equal(u.meters.at(-2)!.activations, 1, skill)
      assert.equal(u.skillReady, end + hz * skills[skill].rest)
      if (skill === 'meteor') assert.ok(u.meters.at(-2)!.damage > 0)
      if (skill === 'spring' || skill === 'purify') {
        until(b, end + 2)
        assert.ok(v.hp > 400)
      }
      if (skill === 'curse') assert.ok(b.teams.dusk.some((f) => f.cursed > 0))
      if (skill === 'morph') assert.ok(u.morphed > end)
      if (skill === 'channel') assert.ok(u.channel > end)
      until(b, end + 120)
      assert.ok(b.fighters.every((f) => f.hp === f.body.actor.read('Health')))
    } finally {
      b.dispose()
    }
  }
})
test('a live mirror changes ownership while a wall intercepts and stores the same bolt', () => {
  for (const skill of ['mirror', 'aegis', 'freeze', 'reverse'] as const) {
    const b = sandbox({ skill }, { spell: define('projectile', 'wind') })
    try {
      const [u] = b.teams.dawn,
        [foe] = b.teams.dusk
      u.first = u.skillReady = 1
      u.nextAttack = 500
      foe.release = 89
      until(b, 115)
      if (skill === 'aegis') {
        assert.equal(b.missiles.length, 0)
        assert.ok(b.zones[0].stored > 0)
      } else if (skill === 'freeze') {
        const m = b.missiles[0],
          age = m.age
        until(b, 125)
        assert.equal(m.age, age)
        assert.ok(m.cast.node.elements.includes('ice'))
      } else if (skill === 'mirror') assert.equal(b.missiles[0].cast.source, u)
      else assert.ok(b.missiles[0].diverted)
    } finally {
      b.dispose()
    }
  }
})
test('the first hands teach contracts, supportive spells and reactive shields', () => {
  const team = start(openingSeed).party.dawn
  const original = structuredClone(team)
  const next = applyDraft(openingSeed, 1, 'dawn', team, {
    rerolls: 0,
    picks: [{ card: 'pact-grand', target: 0 }],
  })
  assert.equal(next.units[0].pact, 'grand')
  assert.equal(casting(next.units[0]).wind, casting(team.units[0]).wind + 2 * hz)
  assert.equal(casting(next.units[0]).power, 2.5)
  assert.ok(offer(openingSeed, 2, 'dawn', next).some((c) => c.id === 'skill-dome'))
  assert.ok(offer(openingSeed, 3, 'dawn', next).some((c) => c.id === 'passive-recharge'))
  assert.deepEqual(team, original)
})
test('all contracts remain finite with nested casts, keeping the original spell intact', () => {
  const spell = compose(
    define('projectile', 'ice'),
    { op: 'branch', when: 'cast', form: 'orb', ratio: 0.5, count: 1 },
    { round: 1, card: 'orb' },
    stream(19),
  )
  const before = structuredClone(spell)
  for (const pact of Object.keys(contracts) as Pact[]) {
    const b = sandbox({ spell, pact })
    try {
      const [u] = b.teams.dawn
      u.first = 1
      until(b, 600)
      assert.ok(u.attacks >= 1, pact)
      assert.ok(u.body.actor.read('Mana') >= 0)
      assert.ok(b.inFlight <= combatRules.inFlight)
      if (pact === 'blood') assert.ok(u.hp < u.maxHp)
      if (pact === 'pure' || pact === 'compress') assert.equal(u.meters[1].activations, 0)
      if (pact === 'mono') assert.ok(u.plan.every((p) => p.elements.join() === 'ice'))
      if (pact === 'glass') assert.equal(u.maxHp, 250)
      if (pact === 'finale') assert.equal(u.attacks, 1)
      if (pact === 'scatter') assert.ok(u.meters[0].activations >= 12)
      assert.deepEqual(spell, before)
    } finally {
      b.dispose()
    }
  }
})

test('two supports share one recipient budget that resets for a new battle', () => {
  const b = sandbox({ skill: 'dome' }, {}, 3)
  try {
    const [a, v, c] = b.teams.dawn
    c.animal.skill = 'dome'
    // Keep the second animal lowest on shields. Both allies provide 14 per cast.
    a.body.guard(45)
    c.body.guard(45)
    for (let i = 1; i <= 4; i++) {
      v.body.ward(-16)
      v.body.guard(-45)
      a.release = c.release = i * 150
      until(b, i * 150)
    }
    assert.equal(v.received, 90)
    assert.equal(a.warded + c.warded, 90)
    assert.ok(a.warded > 0 && c.warded > 0)
    assert.equal(v.body.actor.read('Ward'), 6)
    assert.equal(v.body.actor.read('Barrier'), 0)
    const fresh = battle(b.seed, b.round + 1, b.party)
    try {
      assert.ok(fresh.fighters.every((u) => u.received === 0))
    } finally {
      fresh.dispose()
    }
  } finally {
    b.dispose()
  }
})
