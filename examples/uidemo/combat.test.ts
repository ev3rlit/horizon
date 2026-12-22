import { test } from 'node:test'
import assert from 'node:assert/strict'
import { battle, type Run } from './combat'
function setup(stage = 0, auto = true, ids = [0, 1, 2]): Run {
  return {
    stage,
    auto,
    speed: 1,
    tick: 0,
    casts: [],
    team: ids.map((id) => ({ id, hp: 110, attack: 20, skill: 1 })),
  }
}
test('E · GAS resolves a timed shield, rejects early repeated casts, and restores the exact timeline', () => {
  for (const [when, damage] of [
    [8, -110],
    [13, -20],
    [16, -110],
  ]) {
    const save = setup(0, false),
      b = battle(save)
    for (let i = 0; i < 16; i++) {
      if (i === when) {
        assert.ok(b.trigger(1))
        assert.ok(!b.trigger(1))
      }
      b.advance()
    }
    if (when === 16) assert.ok(!b.trigger(1))
    assert.equal(b.log.find((h) => h.action === '광역 충격')?.delta, damage)
    const copy = battle({ ...structuredClone(save), speed: 2 })
    assert.deepEqual(b.view(), copy.view())
    assert.deepEqual(b.log, copy.log)
    copy.dispose()
    b.dispose()
  }
})
test('starting party completes all deliveries and optional abilities commit', () => {
  for (let i = 0; i <= 6; i++) {
    const b = battle(setup(i))
    let result
    while (!result) result = b.advance()
    assert.equal(result, 'win', String(i))
    b.dispose()
  }
  for (const ids of [
    [3, 4, 5],
    [6, 7, 0],
  ]) {
    const b = battle(setup(5, false, ids))
    for (let i = 0; i < 3; i++) assert.ok(b.trigger(i))
    assert.ok(
      b
        .view()
        .slice(0, 3)
        .every((a) => a.cd > 0),
    )
    b.dispose()
  }
})

test('E · same tick inputs at both speed settings including a manual override during auto', () => {
  const results = ([1, 2] as const).map((speed) => {
    const run = { ...setup(5, true), speed }
    const b = battle(run)
    for (let t = 0; t < 16; t++) {
      if (t === 9) assert.ok(b.trigger(1))
      b.advance()
    }
    const events = b.log.slice()
    b.dispose()
    return { events, casts: run.casts }
  })
  assert.deepEqual(results[0], results[1])
  assert.equal(results[0].events.find((e) => e.action === '광역 충격')!.delta, -19)
})
