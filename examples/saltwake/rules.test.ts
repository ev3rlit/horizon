import test from 'node:test'
import assert from 'node:assert/strict'
import { spells as s } from 'everlight-engine/gameplay'
import { harbor } from './harbor'
import { rules, compileHarbor, Return } from './charter'

test('replacing only a grant changes both quote and acceptance without spending a command on preview', () => {
  const lock = s.effect('ShortRest', s.duration(s.seconds(2)), s.grantTag('Cooldown.Short'))
  const cheap = s.ability(
    'Ring.Cheap',
    s.commit('Sound', s.pay(s.cost('Echo', 1)), { cooldown: lock }),
    s.apply(s.target(), Return),
  )
  const changed = s.install({ ...rules, scheduling: 'sample' }, cheap)
  const compiled = compileHarbor({
    ...changed,
    actors: changed.actors!.map((actor) => ({
      ...actor,
      grants: actor.grants?.map((key) => (key === 'Ring' ? cheap.id : key)) ?? [],
    })),
  })
  const h = harbor(undefined, 73, compiled)
  try {
    h.start()
    h.tick()
    h.light.setBase('Echo', 1)
    const order = { op: 'ring', lane: 'north' } as const
    const before = h.run.snapshot()
    assert.deepEqual(h.quote(order), { command: order, price: 1, reason: undefined })
    assert.deepEqual(h.run.snapshot(), before)
    assert.ok(h.order(order))
    assert.equal(h.light.read('Echo'), 0)
    assert.equal(Math.round(h.cooldown() * 1e6), 2_000_000)
    assert.equal(h.quote(order).reason, '종소리 1개가 필요해요')
    h.light.setBase('Echo', 1)
    assert.equal(h.quote(order).reason, '종이 아직 울리고 있어요')
    assert.ok(!h.order(order))
  } finally {
    h.run.dispose()
  }
})
