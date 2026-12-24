import assert from 'node:assert/strict'
import test from 'node:test'
import { autoDraft, requiresTarget } from './cards'
import { grow } from './gas'
import { journal, next, open, rally, replay, resume, simulate, start, type Journey } from './journey'
import { openingSeed as seed, restore, session, type Session } from './session'

const play = (j: Journey) => next(j, simulate(j), autoDraft(j.log.seed, j.round, 'dawn', j.party.dawn))
function toDraft(run: Session) {
  if (run.phase !== 'battle') run.toggle()
  while (run.tick()) {}
  assert.equal(run.phase, 'result')
  assert.equal(run.tick(), false)
  run.draft()
}

test('exact-tick replay validates every recorded battle and independently rebuilds the roster', () => {
  let current = start(seed)
  for (let i = 0; i < 12; i++) current = play(current)
  const data = JSON.parse(JSON.stringify(current.log))
  assert.deepEqual(resume(data), current)
  assert.deepEqual(replay(data), current)
  const bad = structuredClone(data)
  bad.turns[1].damage[0]++
  assert.throws(() => replay(bad), /diverged at round 2/)
  data.turns[0].choice.picks[0].card = 'missing'
  assert.throws(() => resume(data), /Invalid card/)
  assert.throws(() => replay({ ...data, version: 99 }))
  assert.throws(() => journal.parse({ seed: -1, turns: [], version: 1 }))
  assert.throws(() => start(2 ** 32))
  assert.equal(start(0).log.seed, 0)
})
test('a stale result cannot advance the next hand', () => {
  const j = start(seed),
    result = simulate(j)
  const choice = autoDraft(seed, 1, 'dawn', j.party.dawn)
  const nextRound = next(j, result, choice)
  assert.throws(() => next(nextRound, result, choice), /Stale/)
  assert.throws(() => next(start(seed + 1), result, choice), /Stale/)
})
test('reopening mid-flight preserves positions, pending events, cooldowns, and the eventual verdict', () => {
  const original = restore(null)
  original.toggle()
  for (let i = 0; i < 96; i++) assert.ok(original.tick())
  const saved = original.save()
  const loaded = restore(saved)
  try {
    assert.equal(loaded.phase, 'paused')
    assert.equal(loaded.tick(), false)
    assert.equal(loaded.save(), saved)
    const snapshot = ({ fight: f }: Session) => ({
      missiles: f.missiles.map(({ x, y, z, age }) => ({ x, y, z, age })),
      fields: f.fields.map((a) => a.center),
      units: f.fighters.map((u) => [u.hp, u.x, u.z, u.body.ready(), u.body.actor.read('Mana')]),
    })
    assert.deepEqual(snapshot(loaded), snapshot(original))
    toDraft(loaded)
    toDraft(original)
    assert.deepEqual(loaded.fight.result(), original.fight.result())
    assert.deepEqual(loaded.advance(loaded.auto()), original.advance(original.auto()))
  } finally {
    original.fight.dispose()
    loaded.fight.dispose()
  }
})
test('changing a selection, restoring a pending target, then picking an animal only modifies that animal', () => {
  const run = restore(null)
  try {
    assert.equal(run.phase, 'ready')
    assert.ok(!run.choose('recruit'))
    assert.ok(!run.tick())
    toDraft(run)
    assert.equal(run.complete(), false)
    assert.equal(run.reroll(), false)
    assert.ok(run.choose('recruit'))
    assert.ok(run.complete())
    assert.equal(run.target(0), false)
    assert.ok(run.choose('split'))
    assert.equal(run.pending, 'split')
    assert.equal(run.complete(), false)
    assert.equal(run.target(99), false)
    const copy = restore(run.save())
    try {
      assert.equal(copy.pending, 'split')
      assert.equal(copy.phase, 'draft')
      assert.ok(copy.target(2))
      assert.ok(copy.complete())
      const nextRound = copy.advance()
      assert.equal(nextRound.party.dawn.units[2].spell[1].via?.card, 'split')
      assert.equal(nextRound.party.dawn.units[1].spell.length, 1)
      assert.equal(nextRound.party.dawn.units.length, 3)
      assert.ok(copy.choose('split'))
      assert.ok(!copy.complete())
      assert.ok(run.pending)
    } finally {
      copy.fight.dispose()
    }
  } finally {
    run.fight.dispose()
  }
})
test('choosing K of N and rerolling require exactly K complete assignments from the final offer', () => {
  const j = start(seed)
  j.party.dawn.rules = grow(j.party.dawn.rules, [
    { key: 'cardPickCount', amount: 2 },
    { key: 'cardOfferCount', amount: 4 },
    { key: 'cardRerollCount', amount: 1 },
  ])
  const run = session(j)
  try {
    toDraft(run)
    assert.equal(run.hand.length, 7)
    run.choose(run.hand[0].id)
    assert.ok(run.reroll())
    assert.deepEqual(run.picks, [])
    assert.equal(run.rerolls, 1)
    assert.equal(run.reroll(), false)
    for (const card of run.hand.slice(0, 3)) {
      assert.ok(run.choose(card.id))
      if (requiresTarget(card)) assert.ok(j.party.dawn.units.some((m) => run.target(m.id)))
    }
    assert.equal(run.choose(run.hand[3].id), false)
    assert.ok(run.complete())
    const { choice } = run.advance().log.turns[0]
    assert.deepEqual(choice, { rerolls: 1, picks: run.picks })
  } finally {
    run.fight.dispose()
  }
})
test('streak shields are temporary and the fifth-round guardian does not mutate the enemy declaration', () => {
  let j = start(seed)
  for (let i = 1; i <= 4; i++) {
    j = play(j)
    j.log.turns.at(-1)!.outcome = 'dawn'
    assert.equal(rally(j.log)?.barrier ?? 0, (i - 1) * 15)
  }
  const boss = open(j)
  try {
    assert.equal(boss.round, 5)
    assert.equal(boss.teams.dusk.filter((u) => u.elite).length, 1)
    const guard = boss.teams.dusk[0]
    assert.equal(guard.body.actor.read('Barrier'), 45)
    assert.equal(guard.maxHp, Math.round(guard.animal.stats.health * 1.6))
    assert.equal(boss.teams.dawn[0].body.actor.read('Barrier'), 0)
  } finally {
    boss.dispose()
  }
  j.log.turns.at(-1)!.outcome = 'draw'
  assert.equal(rally(j.log), undefined)
})
test('malformed checkpoints cannot replace a valid game', () => {
  assert.throws(() => restore('!'))
  const run = restore(null)
  try {
    const valid = JSON.parse(run.save())
    assert.throws(() => restore(JSON.stringify({ ...valid, frame: 1 })), /Invalid frame/)
    assert.throws(
      () => restore(JSON.stringify({ ...valid, picks: [{ card: 'split' }] })),
      /Invalid pick/,
    )
    assert.throws(() => restore(JSON.stringify({ ...valid, rerolls: 1 })), /Invalid reroll/)
    assert.equal(run.phase, 'ready')
  } finally {
    run.fight.dispose()
  }
})
