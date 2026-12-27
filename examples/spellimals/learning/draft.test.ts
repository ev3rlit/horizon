import { strict as assert } from 'node:assert'
import test from 'node:test'
import { draft, select } from './draft'
import { applyDraft, autoDraft } from '../cards'
import { next, simulate, start, verdict } from '../journey'
import { session } from '../session'

test('P0-B rejects all masked slots without touching the first draft', () => {
  const game = start(47341),
    saved = structuredClone(game),
    menu = draft(game)
  assert.deepEqual(
    menu.mask.flatMap((ok, i) => (ok ? [i] : [])),
    [0, 8, 9, 10, 15, 16, 17],
  )
  for (const i of [-1, 0.5, 42, ...menu.mask.flatMap((v, i) => (v ? [] : [i]))]) {
    assert.throws(() => select(menu, i), /Invalid action/)
  }
  assert.deepEqual(game, saved)
  const report = simulate(game)
  assert.throws(() => next(game, { ...report, round: 2 }, select(menu, 8)), /Stale/)
  assert.deepEqual(
    next(game, report, select(menu, 8)),
    next(saved, report, autoDraft(47341, 1, 'dawn', saved.party.dawn)),
  )
})
for (const [actions, frames] of [
  [
    [8, 2, 0, 1],
    [1413, 1778, 1953, 1754],
  ],
  [
    [0, 2, 0, 2],
    [1126, 2100, 2100, 2100],
  ],
]) {
  test('P0-A/C manual and direct paths ' + actions, () => {
    let game = start(47341)
    for (const [i, a] of actions.entries()) {
      const menu = draft(game),
        choice = select(menu, a)
      if (i > 0) assert.deepEqual(choice, autoDraft(47341, i + 1, 'dawn', game.party.dawn))
      if (i === 3) {
        assert.deepEqual(
          choice.picks.map((p) => [p.card, p.target]),
          [
            ['ice', a - 1],
            ['pact-frenzy', a + 1],
          ],
        )
        const [first, second] = choice.picks
        for (const picks of [
          [first],
          [first, first],
          [first, { ...second, target: game.party.dawn.units.length }],
        ]) {
          assert.throws(() => applyDraft(47341, 4, 'dawn', game.party.dawn, { rerolls: 0, picks }))
        }
        assert.equal(menu.mask[1], actions[0] === 8)
        if (actions[0] === 8)
          assert.deepEqual(select(menu, 8).picks, [{ card: 'pact-frenzy', target: 0 }, first])
      }
      const run = session(game, true)
      try {
        while (run.tick()) {}
        run.draft()
        for (const p of choice.picks) {
          assert.ok(run.choose(p.card))
          if (p.target !== undefined) assert.ok(run.target(p.target))
        }
        const report = simulate(game)
        assert.deepEqual(verdict(run.fight.result()), verdict(report))
        game = next(game, report, choice)
        assert.deepEqual(run.advance(), game)
      } finally {
        run.fight.dispose()
      }
    }
    const final = verdict(simulate(game))
    assert.deepEqual(
      [...game.log.turns.slice(1), final].map((x) => x.frame),
      frames,
    )
    assert.equal(final.outcome, 'dusk')
  })
}
test('P0-C seventh recruit fights without creating another draft', () => {
  let game = start(102)
  for (const a of [14, 0, 14, 0]) game = next(game, simulate(game), select(draft(game), a))
  assert.equal(game.party.dawn.units.length, 7)
  assert.throws(() => draft(game))
  assert.deepEqual(verdict(simulate(game)), { frame: 636, outcome: 'dawn', damage: [492, 365] })
})
