import { test } from 'node:test'
import assert from 'node:assert/strict'
import { counts, create, restore, save, back, top, nav, approve, day } from './model'
import { fixture } from './scenarios'
import {
  readMail,
  claimMail,
  claim,
  quote,
  quantity,
  reviewQuantity,
  purchase,
  missions,
} from './economy'
const now = day * 5
test('B · read, bulk payouts and time boundaries', () => {
  let s = create(fixture('B', now), 25)
  assert.deepEqual(counts(s.g, now), { unread: 2, ready: 2 })
  readMail(s.g, 'A')
  assert.deepEqual(counts(s.g, now), { unread: 1, ready: 2 })
  assert.ok(claimMail(s, now))
  assert.ok(!claimMail(s, now))
  assert.equal(top(s).lines!.length, 2)
  s = restore(save(s)!)
  assert.equal(s.g.bag.coin, 230)
  assert.deepEqual(counts(s.g, now), { unread: 1, ready: 0 })
  readMail(s.g, 'D')
  assert.equal(counts(s.g, now).unread, 0)
  assert.ok(missions(s.g, now)[0].ready)
  s = create(fixture('B', now), 25)
  claimMail(s, now + 50000)
  assert.equal(s.g.bag.coin, 210)
  assert.ok(claim(s, now - 1, 'today'))
  assert.ok(claim(s, now, 'today'))
  assert.ok(!claim(s, now, 'today'))
  s.g.cleared = 1
  assert.ok(!claim(s, s.g.eventEnd, 'event'))
})
test('C · nested cancel and late inventory changes never resize an order', () => {
  const s = create(fixture('C'), 24)
  assert.deepEqual(quote(s.g, 0, 3), { item: 'ink', max: 3, after: 5, price: 20, left: 5, reason: '' })
  quantity(s, { op: 'buy', index: 0, item: 'ink' })
  top(s).quantity = 3
  reviewQuantity(s)
  back(s)
  assert.equal(top(s).quantity, 3)
  back(s)
  assert.equal(s.g.bag.coin, 65)
  quantity(s, { op: 'buy', index: 0, item: 'ink' })
  top(s).quantity = 3
  reviewQuantity(s)
  s.g.stock[0] = 2
  assert.ok(!approve(s, nav.top(s.h).key, (o) => purchase(s, o.index!, o.n!)))
  assert.match(top(s).message!, /최대 2/)
  assert.equal(s.g.bag.coin, 65)
})
