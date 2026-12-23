import test from 'node:test'
import assert from 'node:assert/strict'
import { openBattle } from '../examples/metrics/battle'

test('the interactive encounter starts at the acceptance checkpoint and can replay either outcome', () => {
  const live = openBattle()
  try {
    const before = live.read()
    assert.deepEqual(before, {
      tick: 12e6,
      next: 15e6,
      playing: false,
      dps: 30,
      damage: 150,
      lifetime: 30,
      quest: 12,
      baseline: 18,
      completion: null,
    })
    const saved = live.save()
    live.advance(90)
    assert.deepEqual(live.read(), before)
    live.next()
    assert.equal(live.read().dps, 10)
    live.next()
    assert.equal(live.read().dps, 0)
    assert.deepEqual(
      live.recording('dps').map((p) => p.value),
      [0, 20, 30, 10, 0],
    )
    live.hunt()
    assert.equal(live.read().quest, 13)
    live.hunt(true)
    assert.equal(live.read().lifetime, 48)
    const done = live.read()
    assert.equal(done.completion?.sequence, 1)
    live.hunt()
    assert.deepEqual(live.read(), done)
    const completed = live.save()
    live.restore(saved)
    assert.deepEqual(live.read(), before)
    live.toggle()
    live.advance(1.2)
    live.strike(50)
    assert.equal(live.read().dps, 40)
    live.step()
    assert.equal(live.read().playing, false)
    live.strike(100)
    assert.equal(live.read().damage, 300)
    live.restore(completed)
    assert.deepEqual(live.read(), done)
    const other = openBattle()
    other.restore(completed)
    assert.deepEqual(other.read(), done)
    other.close()
    for (const broken of ['{', '{}', saved.replace('"owner":"Ranger"', '"owner":"Mage"')]) {
      assert.throws(() => live.restore(broken))
      assert.deepEqual(live.read(), done)
    }
    live.reset()
    assert.deepEqual(live.read(), before)
  } finally {
    live.close()
  }
})
