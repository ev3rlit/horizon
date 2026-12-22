import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  create,
  go,
  reviewLevel,
  top,
  current,
  back,
  popup,
  station,
  launch,
  step,
  save,
  restore,
  approve,
  nav,
  who,
  ask,
} from './model'
import { fixture } from './scenarios'
function journey(map = false) {
  const s = create(fixture('A'))
  go(s, 2)
  if (map) go(s, 14)
  else {
    go(s, 6, { filter: '기관사', sort: true })
    nav.top(s.h).scroll = 27
    go(s, 7, { hero: 0 })
    go(s, 8, { hero: 0 })
    reviewLevel(s)
    assert.equal(top(s).message, '야광 잉크 2개 부족')
    popup(s, 4, { item: 'ink' })
  }
  station(s, 1, map ? undefined : 'ink')
  go(s, 16, { stage: 1 })
  go(s, 17, { stage: 1 })
  return s
}
test('A · restoration before and after reward, cancelled confirmation and double approval', () => {
  let s = journey()
  assert.ok(launch(s))
  assert.ok(!launch(s))
  for (let i = 0; i < 12; i++) step(s)
  const next = restore(save(s)!)
  assert.deepEqual(next.engine?.view(), s.engine?.view())
  for (const x of [next, s]) {
    for (let i = 0; i < 120; i++) step(x)
    assert.equal(top(x).id, 'U06')
  }
  assert.deepEqual(JSON.parse(save(s)!), JSON.parse(save(next)!))
  s = restore(save(s)!)
  assert.equal(current(s).page, 20)
  back(s)
  assert.equal(current(s).goal, 5)
  assert.equal(s.g.bag.ink, 3)
  reviewLevel(s)
  s = restore(save(s)!)
  assert.equal(top(s).id, 'P08')
  reviewLevel(s)
  const key = nav.top(s.h).key
  assert.ok(approve(s, key))
  assert.ok(!approve(s, key))
  const { ink, coin, ticket } = s.g.bag
  assert.deepEqual([who(s).lv, ink, coin, ticket], [5, 0, 80, 1])
  back(s)
  assert.equal(current(s).filter, '기관사')
  assert.equal(nav.top(s.h).scroll, 27)
})
test('A · cancel, exit, retry and map return', () => {
  const s = journey()
  back(s)
  assert.equal(s.g.bag.ticket, 2)
  assert.equal(s.g.seed, 731)
  go(s, 17, { stage: 1 })
  launch(s)
  back(s)
  go(s, 5)
  ask(s, 'reset', { op: 'defaults' })
  back(s)
  back(s)
  step(s)
  assert.equal(s.g.fight!.tick, 0)
  ask(s, 'exit', { op: 'retire' })
  approve(s, nav.top(s.h).key)
  back(s)
  assert.equal(s.g.bag.ink, 1)
  assert.equal(s.g.bag.ticket, 1)
  assert.equal(current(s).page, 8)
  const map = journey(true)
  launch(map)
  for (let i = 0; i < 120; i++) step(map)
  back(map)
  back(map)
  assert.equal(current(map).page, 15)
})

test('no UI · repeated deliveries fund all eight crew without waiting for time or a lucky draw', async () => {
  const { collect } = await import('./collection')
  const s = create(undefined, 2)
  s.g.guide = false
  for (let attempt = 0; attempt < 36 && s.g.crew.length < 8; attempt++) {
    const stage = s.g.bag.ticket ? 0 : 6
    go(s, 14)
    station(s, stage)
    go(s, 16, { stage })
    go(s, 17, { stage })
    assert.ok(launch(s))
    while (s.g.fight) step(s)
    assert.ok(s.g.result?.win)
    go(s, 2)
    go(s, 21)
    while (s.g.bag.invite > 0 && s.g.crew.length < 8) {
      assert.ok(collect(s, { op: 'draw', n: 1 }))
      back(s)
    }
    go(s, 24)
    while (s.g.bag.seal >= 2 && s.g.crew.length < 8) {
      const index = [0, 1, 2, 3, 4, 5, 6, 7].find((id) => !s.g.crew.some((m) => m.id === id))
      assert.ok(collect(s, { op: 'trade', index }))
      back(s)
    }
    go(s, 2)
  }
  assert.equal(new Set(s.g.crew.map((m) => m.id)).size, 8)
})
