import assert from 'node:assert/strict'
import { restoreTrials, snapshot } from '../../scripts/restore-trials.mjs'
import { tale } from './tale.ts'
import { bookmark } from './bookmark.ts'
import { decide, apply } from './pilgrims.ts'

restoreTrials(1317, ({ seed, pick, at, compare }) => {
  const live = tale(undefined, seed)
  let resumed = tale(undefined, seed)
  try {
    for (let i = 0; i < 96; i++) {
      const { phase, moves, kills } = live.state
      at({ i, phase })
      if (phase === 'won' || phase === 'dead')
        return { phase, moves, kills, draws: live.api.randomCursor }
      const planned = decide(live, seed % 3 === 0 ? 'ridge' : 'read')
      const options = live.options()
      const next =
        'choice' in planned
          ? { ...planned, choice: pick(2) }
          : pick(9) === 2
            ? options[pick(options.length)]
            : planned
      const book = snapshot(resumed.run)
      const reward = 'choice' in next
      const preview = reward ? resumed.previewPath(next.choice, next.revision) : resumed.preview(next)
      assert.deepEqual(snapshot(resumed.run), book)
      const saved = bookmark(
        JSON.stringify({ book, ...(reward ? { choice: next.choice } : { peek: next }) }),
      )
      resumed.run.dispose()
      resumed = saved.game
      if (reward) {
        assert.equal(saved.choice, next.choice)
        assert.deepEqual(resumed.previewPath(saved.choice, next.revision), preview)
      } else assert.deepEqual(saved.pending.turn, preview)
      compare(live.run, resumed.run)
      assert.ok(apply(live, next))
      assert.ok(apply(resumed, next))
      assert.equal(apply(resumed, next), false)
      compare(live.run, resumed.run)
    }
    throw Error('No ending after 96 decisions')
  } finally {
    live.run.dispose()
    resumed.run.dispose()
  }
})
