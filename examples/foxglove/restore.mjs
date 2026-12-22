import assert from 'node:assert/strict'
import { checkpoint, reference, restoreTrials } from '../../scripts/restore-trials.mjs'
import { createRun, restoreRun, step, choose, reroll } from './game.ts'

const control = await reference(new URL('./game.ts', import.meta.url))
restoreTrials(941, ({ seed, pick, at, compare }) => {
  const live = control.createRun(seed)
  let resumed = createRun(seed)
  const consume = () => assert.deepEqual(resumed.effects.splice(0), live.effects.splice(0))
  function reload() {
    consume()
    const previous = resumed.stats.run
    resumed = restoreRun(checkpoint(live.stats.run, previous))
    previous.dispose()
    assert.equal(resumed.effects.length, 0)
    compare(live.stats.run, resumed.stats.run)
  }
  try {
    const radius = pick(115) + 80
    for (let frame = 0; frame < 14400; frame++) {
      const { mode } = live
      at({ frame, mode })
      if (mode === 'loss' || mode === 'victory') {
        reload()
        return { mode, frame: live.frame, kills: live.stats.read('kills'), hp: live.stats.read('hp') }
      }
      const input = { x: Math.cos(frame / radius), z: Math.sin(frame / radius), dash: pick(115) === 0 }
      control.step(live, input)
      step(resumed, input)
      consume()
      while (live.mode === 'choose') {
        reload()
        if (pick(8) === 1) {
          control.reroll(live)
          reroll(resumed)
          reload()
        }
        const skill = live.choices[pick(live.choices.length)]
        control.choose(live, skill)
        choose(resumed, skill)
        consume()
      }
      // Exercise the boundary and the first tick of the next wave.
      if (pick(223) === 0 || live.frame % 1440 <= 1) reload()
    }
    throw Error('No ending after four minutes')
  } finally {
    live.stats.run.dispose()
    resumed.stats.run.dispose()
  }
})
