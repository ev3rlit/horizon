// Fresh programs on both sides of a JSON transport. The receiver independently
// reconstructs the expected prefix and the full unbudgeted notification stream.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createExecutionScheduler, restoreExecutionScheduler } from 'everlight-engine/worlds'
import { advance, battle, take, tape } from '../examples/rendering/execution/battle.ts'

const world = battle('east')
const clock = 'sim'
const inputs = [{ scope: world.read().scope, source: ['attack'], at: tape.attackAt, clock, revision: 1 }]
const s = take(createExecutionScheduler([{ world, clock, inputs }]))
const prefixes = []
for (let i = 0; i < 60; i++) {
  take(s.advance(i === 0 ? tape.final / 1e6 : 0, 'virtual', { maxSteps: 1 }))
  prefixes.push(take(s.snapshot()))
}
world.dispose()
if (process.argv[2] === 'write') {
  process.stdout.write(JSON.stringify(prefixes))
} else {
  const all = JSON.parse(readFileSync(0, 'utf8'))
  assert.equal(all.length, 60)
  const direct = battle('east')
  const reference = advance(direct, 1, 0, tape.final)
  const expected = JSON.parse(JSON.stringify(reference, (k, v) => (k === 'generation' ? 2 : v)))
  assert.equal(expected.notices.length, 60)
  for (const [i, saved] of all.entries()) {
    const world = battle('east', false, saved.entries[0].world)
    const resumed = take(restoreExecutionScheduler([{ world, clock }], saved, prefixes[i]))
    const seen = []
    world.subscribe((c) => seen.push([c.tick, c.at, c.state]))
    assert.deepEqual(take(resumed.advance(0)).notices, expected.notices.slice(i + 1))
    assert.deepEqual(
      seen,
      prefixes.slice(i + 1).map((q) => {
        const { tick, at, state } = q.entries[0].world
        return [tick, at, state]
      }),
    )
    assert.equal(take(resumed.advance(0)).notices.length, 0)
    assert.deepEqual(world.read().state, direct.read().state)
    world.dispose()
  }
  direct.dispose()
}
