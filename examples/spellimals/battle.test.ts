import assert from 'node:assert/strict'
import test from 'node:test'
import { battle, combatRules, type Battle } from './battle'
import { cards, autoDraft, sides, type Party } from './cards'
import { next, open, simulate, start, verdict } from './journey'
import { compose, define, stream, type Form, type Element } from './spell'
import { openingSeed as seed } from './session'
import { wall } from './flight'

function duel(left: Form, right: Form, one: Element = 'fire', two: Element = 'ice'): Party {
  const { party } = start(seed)
  for (const side of sides) {
    const u = party[side].units[0]
    const ally = side === 'dawn'
    party[side].units = [
      {
        ...u,
        spell: define(ally ? left : right, ally ? one : two),
        stats: { ...u.stats, power: 15, health: 120, pace: 0, resist: 0 },
      },
    ]
  }
  return party
}
function finish(fight: Battle) {
  while (fight.tick()) {
    assert.ok(fight.frame <= combatRules.frames)
    assert.ok(fight.inFlight <= combatRules.inFlight)
  }
  return fight.result()
}
test('the first battle has a stable verdict, damage accounting, a terminal state and no changes to declarations', () => {
  const j = start(seed),
    before = structuredClone(j)
  const b = open(j)
  try {
    assert.equal(b.frame, 0)
    assert.throws(() => b.result(), /active/)
    const report = finish(b)
    assert.deepEqual(verdict(report), { outcome: 'dusk', frame: 1662, damage: [338, 439] })
    assert.deepEqual(j, before)
    assert.equal(b.active('dawn').length, 0)
    assert.equal(b.tick(), false)
    assert.deepEqual(b.result(), report)
    assert.deepEqual(report, simulate(start(seed)))
    for (const f of b.fighters) {
      assert.equal(f.body.actor.read('Health'), f.hp)
      assert.ok(f.x >= -wall.x && f.x <= wall.x && f.z >= -wall.z && f.z <= wall.z)
      for (const key of ['activations', 'damage', 'healing', 'kills'] as const)
        assert.equal(
          f.stats[key],
          f.meters.reduce((n, m) => n + m[key], 0),
        )
    }
  } finally {
    b.dispose()
  }
})
test('simultaneous fire and ice destroy both missiles and a stalemate terminates at 35 seconds', () => {
  const b = battle(24, 1, duel('projectile', 'projectile'))
  try {
    for (const hero of b.fighters) {
      hero.release = 30
    }
    let clashes = 0
    while (b.tick()) {
      if (b.events.some((e) => e.kind === 'clash')) {
        clashes++
        assert.equal(b.missiles.length, 0)
        assert.ok(b.fighters.every((u) => u.hp === u.maxHp))
        break
      }
    }
    assert.equal(clashes, 1)
  } finally {
    b.dispose()
  }
  const draw = battle(26, 1, duel('projectile', 'projectile'))
  try {
    for (const u of draw.fighters) u.release = combatRules.frames + 1
    const report = finish(draw)
    assert.equal(report.outcome, 'draw')
    assert.equal(report.frame, combatRules.frames)
  } finally {
    draw.dispose()
  }
})
test('split side shots clear the initial victim and the report attributes their damage to a child node', () => {
  const j = start(seed)
  const evolved = next(j, simulate(j), { picks: [{ card: 'split', target: 0 }], rerolls: 0 })
  const b = open(evolved)
  try {
    assert.equal(b.frame, 0)
    assert.ok(b.fighters.every((u) => u.hp === u.maxHp))
    let forked = false
    while (b.tick()) {
      const forks = b.missiles.filter((m) => m.cast.source === b.teams.dawn[0] && m.cast.ignore)
      if (!forked && forks.length) {
        assert.equal(forks.length, 2)
        assert.notEqual(forks[0].cast.target, forks[1].cast.target)
        assert.ok(
          forks.every(
            (m) => m.cast.target !== m.cast.ignore && m.crossed.has(m.cast.ignore!.body.actor.id),
          ),
        )
        forked = true
      }
    }
    assert.ok(forked)
    const first = b.result().units[0]
    assert.deepEqual(
      first.nodes.map((m) => [m.activations, m.damage]),
      [
        [6, 99],
        [18, 84],
      ],
    )
    assert.equal(first.skill.damage, 81)
    assert.equal(first.damage, 264)
  } finally {
    b.dispose()
  }
})
test('all five forms execute distinct mechanics, including a three-pulse field, a shield and an orb burst', () => {
  const tests = [
    ['beam', 'beam'],
    ['shield', 'ward'],
    ['orb', 'burst'],
    ['field', 'pulse'],
    ['projectile', 'hit'],
  ] as const
  for (const [form, kind] of tests) {
    const b = battle(16, 1, duel(form, 'beam', 'wind', 'light'))
    try {
      const a = b.teams.dawn[0]
      a.release = 2
      b.teams.dusk[0].release = 1000
      const frames = []
      while (b.frame < 71 && b.tick()) if (b.events.some((e) => e.kind === kind)) frames.push(b.frame)
      assert.ok(frames.length > 0, form)
      if (form === 'field') assert.deepEqual(frames, [22, 42, 62])
      if (form === 'shield') assert.ok(a.body.actor.read('Barrier') > 0)
      assert.ok(a.stats.damage > 0)
    } finally {
      b.dispose()
    }
  }
})
test('a nested cast/expire chain reaches the shared work limit instead of recursing or growing without bound', () => {
  const party = duel('beam', 'beam', 'ice', 'bolt')
  const u = party.dawn.units[0]
  for (const id of ['nova', ...Array.from({ length: 70 }, () => 'beam')]) {
    const change = cards.get(id)!.action
    assert.equal(change.kind, 'edit')
    // All beams are children of the field that opens on expiry, not
    // siblings competing with it for the original cast's earlier event.
    u.spell = compose(
      u.spell,
      change.change,
      { round: 1, card: id },
      { ...stream(1), pick: (items) => items[id === 'nova' ? 0 : 1] },
    )
  }
  const fight = battle(1, 1, party)
  try {
    const report = finish(fight)
    assert.ok(report.denied > 0)
    assert.ok(fight.teams.dawn[0].meters[1].activations > 0)
    assert.ok(
      fight.teams.dawn[0].stats.activations <=
        combatRules.perCast * fight.teams.dawn[0].meters[0].activations,
    )
  } finally {
    fight.dispose()
  }
})
test('simultaneous branching reserves space for outstanding parents as well as their children', () => {
  const { party } = start(seed)
  const fire = cards.get('projectile')!.action
  assert.equal(fire.kind, 'edit')
  let spell = define('projectile', 'light')
  for (let i = 0; i < 30; i++)
    spell = compose(
      spell,
      fire.change,
      { round: i + 1, card: 'projectile' },
      { ...stream(i), pick: (items) => items[0] },
    )
  for (const side of sides)
    party[side].units = Array.from({ length: 16 }, (_, id) => ({ ...party[side].units[0], id, spell }))
  const b = battle(seed, 4, party)
  try {
    for (const f of b.fighters) f.release = 1
    b.tick()
    assert.equal(b.inFlight, combatRules.inFlight)
    assert.equal(b.denied, 32 * 31 - combatRules.inFlight)
    b.tick()
    assert.equal(b.missiles.length, combatRules.inFlight)
    assert.equal(b.inFlight, combatRules.inFlight)
  } finally {
    b.dispose()
  }
})
test('six simultaneous worlds do not share clocks, impact tags, triggers, meters or RNG state', () => {
  const seeds = Array.from({ length: 6 }, (_, i) => 1001 + i)
  const worlds = seeds.map((n) => open(start(n)))
  try {
    worlds[2].tick()
    assert.deepEqual(
      worlds.map((b) => b.frame),
      [0, 0, 1, 0, 0, 0],
    )
    while (worlds.map((b) => b.tick()).some(Boolean)) {}
    const results = worlds.map((b) => b.result())
    for (const [i, n] of seeds.entries()) {
      const j = start(n)
      assert.deepEqual(results[i], simulate(j))
      const following = next(j, results[i], autoDraft(n, 1, 'dawn', j.party.dawn))
      assert.equal(following.round, 2)
      assert.equal(j.log.turns.length, 0)
    }
  } finally {
    worlds.forEach((b) => b.dispose())
  }
})
