import { test } from 'node:test'
import assert from 'node:assert/strict'
import { confirmOnce } from 'everlight-engine/ui'
import { create } from './model.ts'
import { fixture } from './scenarios.ts'
import { purchase } from './economy.ts'
test('public confirmation consumes the same instance once for Saltwake and shop', async () => {
  const { harbor, preview } = await import('../saltwake/game.ts')
  const h = harbor(),
    order = { op: 'build', kind: 'fire', spot: 0 }
  const price = preview(h, order, 1).price,
    before = h.light.read('Silver')
  function confirm(command, send) {
    let pending = { key: 1, command }
    const click = () => confirmOnce(pending, 1, () => (pending = undefined), send)
    assert.ok(click())
    assert.ok(!click())
  }
  try {
    confirm(order, (o) => h.order(o))
    assert.equal(h.light.read('Silver'), before - price)
    const s = create(fixture('C'), 24)
    confirm({ index: 0, n: 3 }, (o) => purchase(s, o.index, o.n))
    assert.equal(s.g.bag.coin, 5)
  } finally {
    h.run.dispose()
  }
})
