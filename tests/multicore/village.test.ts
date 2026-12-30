import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nodeWorldPool } from 'everlight-engine/worlds/node'
import { ResidentLaboratory } from '../../examples/multi-world-runtime/lab/resident'
import { Laboratory, firstDifference } from '../../examples/multi-world-runtime/lab/laboratory'

for (const start of [86, 120])
  test('W7 • 100 real villages from tick ' + start, async () => {
    const pool = nodeWorldPool(4, new URL('./village-worker.ts', import.meta.url))
    const reference = new Laboratory(start)
    const lab = await ResidentLaboratory.open({ mode: 'parallel', pool }, start)
    try {
      await lab.advance(start)
      reference.advance(start)
      assert.equal(lab.worlds.length, 100)
      assert.equal(new Set(lab.session.execution().owners.map((o) => o.slot)).size, 4)
      const rounds = start === 86 ? 14 : 4
      await lab.select([0, 1])
      await lab.advance(rounds)
      reference.advance(rounds)
      await lab.select([])
      for (const [i, b] of lab.worlds.entries()) {
        assert.deepEqual(b.state, reference.worlds[i].state)
        assert.deepEqual(b.log, reference.worlds[i].log)
        assert.equal(b.tick, reference.worlds[i].tick)
      }
      if (start === 86) {
        const diff = firstDifference(lab.worlds[0], lab.worlds[1])!
        assert.deepEqual(
          [diff.a.tick, diff.a.who, diff.a.job, diff.a.at, diff.b.at],
          [100, 1, 6, 81, 82],
        )
      }
    } finally {
      reference.close()
      await lab.close()
      await pool.close()
    }
  })
test('W7 • pause village one through its first choice', async () => {
  const lab = await ResidentLaboratory.open({ mode: 'serial' }, 86)
  try {
    await lab.advance(86)
    await lab.pause(0, true)
    await lab.advance(4)
    assert.deepEqual(
      lab.worlds.slice(0, 2).map((b) => b.tick),
      [86, 90],
    )
    await lab.pause(0, false)
    await lab.advance()
    assert.deepEqual(
      lab.worlds.slice(0, 2).map((b) => b.tick),
      [87, 91],
    )
    assert.equal(lab.worlds[0].state.store.key, 1)
  } finally {
    await lab.close()
  }
})

test('W7 • restore a paused control branch before consuming its first choice', async () => {
  const lab = await ResidentLaboratory.open({ mode: 'serial' })
  try {
    await lab.advance(2)
    await lab.split(2, true)
    await lab.pause(0, true)
    await lab.select([0, 1])
    await lab.advance()
    const snapshot = structuredClone(await lab.checkpoint())
    const restored = await ResidentLaboratory.restore(snapshot, { mode: 'serial' })
    try {
      assert.equal(restored.saved?.clock.steps, 2)
      assert.equal(restored.worlds[0].paused, true)
      await restored.advance()
      assert.deepEqual(
        restored.worlds.map((b) => b.tick),
        [2, 4],
      )
      await restored.pause(0, false)
      await restored.advance()
      assert.equal(restored.worlds[0].state.store.key, 0)
      assert.deepEqual(
        restored.worlds.map((b) => b.tick),
        [3, 5],
      )
    } finally {
      await restored.close()
    }
  } finally {
    await lab.close()
  }
})
