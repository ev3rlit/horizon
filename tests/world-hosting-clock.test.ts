import assert from 'node:assert/strict'
import test from 'node:test'
import { openExecutionGroup } from '../packages/engine/src/hosting'
import { compileWorlds } from '../packages/engine/src/worlds'
import { counter } from './network-counter'
import { available, exercise } from './world-hosting/h2-execution'
import { shops, take } from './world-hosting/h2-fixed'

test('H2-A/B · whole microseconds do not move a half-tick carry across a deadline', () => {
  const project = compileWorlds({
    version: 1,
    definitions: [{ id: 'Shop', game: counter().game, clock: { hz: 120 } }],
  })
  function run(...samples: number[]) {
    const live = project.create()
    try {
      const world = live.instantiate('Shop', 'North', 71)
      live.start(world)
      for (const us of samples) assert.deepEqual(live.advance(us / 1e6), [])
      const { elapsed, steps, submicro } = live.inspect(world)
      return { elapsed, steps, submicro }
    } finally {
      live.close()
    }
  }
  // 249 / 1e6 * 1e6 is just below 249. Rounding the residual again
  // would lose the first or thirtieth step on the split path.
  for (const [step, deadline] of [
    [1, 8333],
    [30, 250000],
  ]) {
    const one = run(deadline - 0.5)
    assert.deepEqual(one, { elapsed: deadline, steps: step, submicro: -0.5 })
    assert.deepEqual(run(deadline - 249.5, 249), one)
    assert.deepEqual(run(249, deadline - 249.5), one)
    assert.equal(run(deadline - 249.501, 249).steps, step - 1)
  }
})

// Use no work budget to exercise the integer time boundary without simulating
// centuries of game play. The first interval alone rounds back to the right
// integer but its binary conversion used to carry a fictitious -0.5 us.
const first = 2 ** 32 * 1e6 + 6
const end = first + 249
const lossy = 2 ** 33 * 1e6 + 1
const noWork = { maxSteps: 0 }

test('H2-A · exact whole-time samples survive partitioning and a lossy interval costs no sequence', () => {
  for (const times of [[end], [first, end]]) {
    const group = shops('virtual', {}, ['North'])
    try {
      const source = 'virtual'
      const refused = group.sample({ source, seq: 1, atUs: lossy }, noWork)
      assert.ok(!refused.ok && refused.error.code === 'hosting.time')
      assert.equal(group.history().length, 0)
      for (const [i, atUs] of times.entries()) {
        const report = take(group.sample({ source, seq: i + 1, atUs }, noWork))
        assert.deepEqual(
          report.rooms.map((r) => [r.elapsedUs, r.steps]),
          [[atUs, 0]],
        )
      }
    } finally {
      take(group.close())
    }
  }
})

test(
  'H2-D · Execution rejects a lossy interval before funding either room, then accepts the same sequence',
  { skip: available ? false : 'optional Execution runtime absent' },
  async () => {
    const { runtime, room } = await exercise()
    const group = take(openExecutionGroup(runtime, { source: 'virtual', rooms: [room('A'), room('B')] }))
    try {
      const refused = group.sample({ seq: 1, through: lossy }, 0)
      assert.ok(!refused.ok && refused.error.code === 'hosting.time')
      for (const [i, through] of [first, end].entries()) {
        const result = take(group.sample({ seq: i + 1, through }, 0))
        assert.deepEqual(
          result.map((r) => [r.elapsed, r.tick, r.commits.length]),
          [
            [through, 0, 0],
            [through, 0, 0],
          ],
        )
      }
    } finally {
      take(group.close())
    }
  },
)
