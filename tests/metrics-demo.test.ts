import test from 'node:test'
import assert from 'node:assert/strict'
import { openBattle } from '../examples/metrics/battle'

test('recent changes coalesce same-tick writes and never invent deltas for evicted samples', () => {
  const live = openBattle()
  try {
    live.strike(100)
    const first = live.recent()
    assert.equal(first.rows.length, 3)
    assert.equal(first.refreshAt, 600e6)
    assert.equal(first.rows[0].damage.delta, 150)
    assert.equal(first.rows[1].damage.delta, 100)
    assert.equal(first.rows[1].quest.delta, 12)
    live.reset()
    for (let i = 0; i < 600; i++) live.step()
    const idle = live.recent()
    assert.equal(idle.rows.length, 2)
    assert.equal(idle.rows[0].damage.value, 150)
    assert.equal(idle.rows[0].quest.value, 12)
    assert.equal(idle.refreshAt, 615e6)
    live.hunt()
    live.strike(100)
    const late = live.recent()
    assert.deepEqual(late.rows[0].damage, { value: 250, changed: true, delta: null })
    assert.deepEqual(late.rows[1].quest, { value: 13, changed: true, delta: null })
    assert.equal(late.rows[1].damage.value, null)
    const saved = live.save()
    live.strike(50)
    assert.equal(live.recent().rows[0].damage.delta, 50)
    live.restore(saved)
    assert.deepEqual(live.recent(), late)
    for (let i = 0; i < 605; i++) live.step()
    assert.deepEqual(live.recent(), { rows: [], refreshAt: Infinity })
    assert.equal(live.read().damage, 250)
  } finally {
    live.close()
  }
})

test('idle predictions match future expirations without affecting the running world or save', () => {
  const live = openBattle()
  try {
    const saved = live.save()
    assert.deepEqual(live.forecast(), [
      { tick: 15e6, value: 10 },
      { tick: 17e6, value: 0 },
    ])
    assert.equal(live.save(), saved)
    live.toggle()
    live.strike(100)
    const before = live.read()
    const predicted = live.forecast()
    assert.equal(before.playing, true)
    assert.deepEqual(live.read(), before)
    assert.deepEqual(live.recording('dps').at(-1), { tick: 12e6, value: 50 })
    assert.deepEqual(predicted, [
      { tick: 15e6, value: 30 },
      { tick: 17e6, value: 0 },
    ])
    live.advance(5)
    assert.deepEqual(
      live.recording('dps').filter((p) => p.tick > before.tick),
      predicted,
    )
    assert.deepEqual(live.forecast(), [])
    live.restore(saved)
    assert.equal(live.forecast().length, 2)
  } finally {
    live.close()
  }
})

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
