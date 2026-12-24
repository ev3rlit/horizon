import assert from 'node:assert/strict'
import { reference, restoreTrials } from '../../scripts/restore-trials.mjs'
import { restore, session } from './session.ts'
import { start } from './journey.ts'
import { accepts, requiresTarget } from './cards.ts'

const control = await reference(new URL('./session.ts', import.meta.url))
const original = await reference(new URL('./journey.ts', import.meta.url))

// The browser stores inputs and a frame number. Compare their consequences
// as well, so an identical save alone can never count as a restored battle.
function inspect(run) {
  const f = run.fight
  const actor = (u) => u.body.actor.id
  const stats = ['Health', 'Mana', 'Ward', 'WardLimit', 'Resist', 'Pace', 'Barrier', 'Power']
  const tags = ['Rest', 'State.Chill', 'State.Charge', 'State.Exposed']
  const cast = (c) => [
    actor(c.source),
    c.node.id,
    actor(c.target),
    c.at,
    c.angle,
    c.ratio,
    c.budget.remaining,
    c.budget.spent,
  ]
  return {
    snapshot: () => ({
      phase: run.phase,
      save: JSON.parse(run.save()),
      party: run.journey.party,
      hand: run.hand.map((c) => c.id),
      pending: run.pending,
      complete: run.complete(),
      inFlight: f.inFlight,
      denied: f.denied,
      events: f.events,
      fighters: f.fighters.map((u) => [
        actor(u),
        u.x,
        u.z,
        u.hp,
        u.release,
        u.lastCast,u.started,u.skillReady,u.skillEnd,u.passiveReady,u.channel,u.stun,u.cursed,u.silence,u.recharged,u.received,u.blocked,u.warded,u.attacks,u.revived,
        u.lastHit,
        u.drift,
        u.fallen,
        u.meters,
        stats.map((key) => u.body.actor.read(key)),
        tags.map((key) => u.body.actor.readTagCount(key)),
      ]),
      zones:f.zones.map(z=>[z.id,z.kind,z.hp,z.end,z.stored,z.center,z.pair?.map(actor)]),
      fields: f.fields.map((a) => [cast(a.cast), a.center, a.end, a.radius]),
      missiles: f.missiles.map((m) => [
        cast(m.cast),
        m.id,
        m.x,
        m.y,
        m.z,
        m.heading,
        m.age,
        m.bounces,
        m.pierce,
        m.returning,
        [...m.crossed],[...m.touched],
      ]),
      result: f.outcome && f.result(),
    }),
  }
}

restoreTrials(47341, ({ seed, pick, at, compare }) => {
  let live = control.session(original.start(seed), true)
  let loaded = session(start(seed), true)
  let saves = 0,
    airborne = 0,
    targets = 0,
    choices = 0
  function check() {
    compare(inspect(live), inspect(loaded))
  }
  function reopen() {
    const playing = live.phase === 'battle'
    if (playing) {
      live.toggle()
      loaded.toggle()
    }
    check()
    const saved = live.save()
    loaded.fight.dispose()
    loaded = restore(saved)
    check()
    if (live.fight.missiles.length) airborne++
    if (live.pending) targets++
    if (playing) {
      assert.equal(loaded.tick(), false)
      live.toggle()
      loaded.toggle()
    }
    saves++
  }
  try {
    for (let round = 1; round <= 5; round++) {
      let next = 35 + pick(65)
      while (live.phase === 'battle') {
        at({ round, tick: live.fight.frame })
        assert.ok(live.tick())
        assert.ok(loaded.tick())
        assert.deepEqual(loaded.fight.events, live.fight.events)
        if (live.phase === 'battle' && live.fight.frame === next) {
          reopen()
          next += 160 + pick(160)
        }
      }
      assert.equal(live.phase, 'result')
      check()
      live.draft()
      loaded.draft()
      if (live.fight.party.dawn.rules.cardRerollCount && pick(2)) {
        assert.ok(live.reroll() && loaded.reroll())
        reopen()
      }
      const deck = live.hand.slice()
      while (!live.complete()) {
        const preferred = deck.findIndex((c) => c.id === 'pick')
        const [card] = deck.splice(preferred < 0 ? pick(deck.length) : preferred, 1)
        at({ round, card: card.id })
        assert.ok(live.choose(card.id) && loaded.choose(card.id))
        if (requiresTarget(card)) {
          reopen()
          const options = live.fight.party.dawn.units.filter((u) => accepts(u, card))
          const id = options[pick(options.length)].id
          assert.ok(live.target(id) && loaded.target(id))
        }
        choices++
      }
      reopen()
      const a = live.advance(),
        b = loaded.advance()
      assert.deepEqual(b, a)
      live.fight.dispose()
      loaded.fight.dispose()
      live = control.session(a, true)
      loaded = session(b, true)
      check()
    }
    return { saves, airborne, targets, choices, rounds: live.journey.log.turns.length }
  } finally {
    live.fight.dispose()
    loaded.fight.dispose()
  }
})
