import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Simulation, ended } from 'everlight-engine/simulation'
import { simulationPool } from 'everlight-engine/simulation/pool'

const root = resolve('node_modules/everlight-engine')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const clock = manifest.exports['./execution'] ? 'execution' : 'fixed'
const idle = { blue: 0, red: 0 }
const attack = { blue: 1, red: 0 }

// Routing identity is local to each instance. Keep episode, decision, clock,
// inputs, events, observations, masks, rewards and state in the comparison.
function compare(actual, expected) {
  const { world, generation } = actual.token
  assert.deepEqual(actual, { ...expected, token: { ...expected.token, world, generation } })
}

test('both public simulation exports resolve to installed JavaScript without TypeScript support', () => {
  assert.equal(process.features.typescript, false)
  assert.equal(realpathSync(root), root)
  for (const [entry, file] of [
    ['simulation', 'index.js'],
    ['simulation/pool', 'pool.js'],
  ]) {
    const path = fileURLToPath(import.meta.resolve('everlight-engine/' + entry))
    assert.equal(realpathSync(path), resolve(root, 'dist/core/simulation', file))
  }
})

test(
  'JSON restoration keeps an airborne hit and a live cooldown on the installed ' + clock + ' clock',
  () => {
    const original = new Simulation('duel')
    const copy = new Simulation('duel')
    try {
      const initial = original.reset({
        seed: 71,
        limit: 48,
        arena: { projectiles: [{ source: 'red', x: 4, y: 0, vx: -12, vy: 0, damage: 5 }] },
      })
      const hit = original.step(initial.token, attack)
      const save = JSON.parse(JSON.stringify(original.snapshot()))
      assert.equal(save.clock.kind, clock)
      assert.deepEqual(save.arena.airborne, [0])
      assert.equal(hit.views.blue.mask[1], false)
      const resumed = copy.restore(save)
      compare(resumed, hit)
      assert.notEqual(resumed.token.generation, hit.token.generation)
      assert.throws(() => copy.step(hit.token, idle), /stale/)
      for (let i = 0; i < 3; i++) {
        compare(copy.step(copy.observe().token, idle), original.step(original.observe().token, idle))
      }
      const final = copy.observe()
      assert.equal(ended(final), true)
      assert.deepEqual(
        [final.reason, final.tick, final.state.blue.hp, final.state.red.hp],
        ['limit', 48, 95, 88],
      )
      assert.deepEqual(copy.snapshot().arena, original.snapshot().arena)
    } finally {
      original.dispose()
      copy.dispose()
    }
  },
)

test('two packaged JS workers preserve a sibling and recover checkpoint plus journal once', async () => {
  const pool = simulationPool({ capacity: 2, workers: 2, checkpointEvery: 2 })
  const serial = new Simulation('control')
  try {
    const config = { seed: 71, limit: 48 }
    let expected = serial.reset({ ...config, timing: 'fixed' })
    let current = await pool.reset(0, config)
    const sibling = await pool.reset(1, { seed: 72 })
    compare(current, expected)
    const threads = pool.inspect().threads
    assert.equal(new Set(threads).size, 2)
    assert.ok(threads.every((id) => id > 0))
    for (const actions of [attack, idle, idle]) {
      current = await pool.step(0, current.token, actions)
      expected = serial.step(expected.token, actions)
      compare(current, expected)
    }
    await pool.terminate(0)
    const restored = await pool.observe(0)
    assert.ok(restored.token.generation > current.token.generation)
    compare(restored, expected)
    await assert.rejects(pool.step(0, current.token, idle), /stale/)
    const final = await pool.step(0, restored.token, idle)
    compare(final, serial.step(expected.token, idle))
    assert.deepEqual([final.tick, final.token.decision, final.reason], [48, 4, 'limit'])
    assert.deepEqual(await pool.observe(1), sibling)
    const { recovered, discarded, reused } = pool.inspect()
    assert.deepEqual([recovered, discarded, reused], [1, 0, 4])
  } finally {
    serial.dispose()
    await pool.close()
  }
  const { worlds, workers, subscriptions, queued, borrowed } = pool.inspect()
  assert.deepEqual([worlds, workers, subscriptions, queued, borrowed], [0, 0, 0, 0, 0])
})
