import assert from 'node:assert/strict'
import { checkpoint, reference, restoreTrials } from '../../scripts/restore-trials.mjs'
import { march, restore } from './battle.ts'
import { chapters, hz, lanes, roles, seconds } from './company.ts'

const control = await reference(new URL('./battle.ts', import.meta.url))
const firstSeed = 41
restoreTrials(firstSeed, ({ seed, pick, at, compare }) => {
  const chapter = (((seed - firstSeed) % chapters.length) + chapters.length) % chapters.length
  const live = control.march(seed, chapter)
  let resumed = march(seed, chapter)
  let saves = 0,
    windups = 0,
    tailwinds = 0,
    next = 0
  function roundTrip() {
    compare(live.run, resumed.run)
    const state = checkpoint(live.run, resumed.run)
    resumed.run.dispose()
    resumed = restore(state)
    saves++
    if (resumed.state.units.some((u) => u.windup)) windups++
    if (resumed.state.units.some((u) => resumed.actor(u.id).readTagCount('March.Wind'))) tailwinds++
    assert.deepEqual(resumed.events, [])
    assert.deepEqual(live.nextRaid(), resumed.nextRaid())
    assert.equal(live.rallyCooldown(), resumed.rallyCooldown())
    compare(live.run, resumed.run)
  }
  try {
    for (let i = 0; i < hz * seconds; i++) {
      at({ i, chapter })
      if (i === next) {
        const pause = i > 0 && pick(3) === 0
        if (pause)
          for (const game of [live, resumed]) {
            assert.ok(game.pause())
            assert.equal(game.tick(), false)
          }
        roundTrip()
        if (pause) for (const game of [live, resumed]) assert.ok(game.pause())
        next += 1 + pick(hz * 3)
      }
      // Include early defeats. A quarter of the players stop after the
      // first deployment, leaving the gate and the free patrol on their own.
      if (i === 0 || (seed % 4 !== 0 && i % (hz / 2) === 0)) {
        const lane = lanes[pick(lanes.length)]
        const role = roles[pick(roles.length)]
        const revision = live.state.revision
        const op = i === 0 ? 'send' : pick(8) === 0 ? 'rally' : pick(9) === 0 ? 'flag' : 'send'
        const order = op === 'send' ? { op, lane, role, revision } : { op, lane, revision }
        const applied = live.order(order)
        assert.equal(resumed.order(order), applied)
        if (applied) assert.equal(resumed.order(order), false)
      }
      assert.equal(live.tick(), true)
      assert.equal(resumed.tick(), true)
      assert.deepEqual(resumed.events, live.events)
      live.events.length = resumed.events.length = 0
      if (live.terminal()) {
        roundTrip()
        return {
          chapter,
          saves,
          windups,
          tailwinds,
          phase: live.state.phase,
          frame: live.frame(),
          blue: live.life('blue'),
          red: live.life('red'),
        }
      }
    }
    throw Error('No ending at the time limit')
  } finally {
    for (const game of [live, resumed]) {
      game.run.dispose()
      assert.ok(Object.values(game.api.resources()).every((n) => n === 0))
    }
  }
})
