import assert from 'node:assert/strict'
import test from 'node:test'
import { harbor, type Harbor, type Order } from './harbor'
import { preview } from './forecast'
import { reefs, distance } from './chart'
import { type TowerKind, emplacements } from './fleets'
const build = (h: Harbor, spot: number, kind: TowerKind) => {
  assert.equal(h.order({ op: 'build', spot, kind }), true)
  return h.towerAt(spot)!
}
function stock(h: Harbor, amount = 500) {
  assert.equal(h.light.setBase('Silver', amount).status, 'Succeeded')
}
const save = (h: Harbor) => JSON.parse(JSON.stringify(h.run.snapshot()))
test('build preview, cancelled order, overdraw, stale tower ID and repeated upgrade do not charge', () => {
  const h = harbor()
  const before = save(h),
    order: Order = { op: 'build', spot: 2, kind: 'bolt' }
  const quote = preview(h, order)
  assert.equal(quote.price, 42)
  assert.equal(quote.range, 158)
  assert.deepEqual(save(h), before)
  const t = build(h, 2, 'bolt')
  assert.equal(h.light.read('Silver'), 56)
  const upgrade = { op: 'upgrade', spot: 2, id: t.id } as const
  assert.equal(preview(h, upgrade).power, 29)
  assert.ok(h.order(upgrade))
  assert.equal(h.light.read('Silver'), 10)
  const checkpoint = save(h)
  for (const invalid of [
    order,
    upgrade,
    { op: 'build', spot: 8, kind: 'fire' } as const,
    { op: 'sell', spot: 2, id: t.id + 1 } as const,
  ])
    assert.ok(!h.order(invalid))
  const denied: Order = { op: 'build', spot: 3, kind: 'fire' }
  assert.ok(!h.order(denied))
  assert.match(preview(h, denied).reason!, /44개 부족/)
  assert.equal(preview(h, denied).range, 154)
  assert.deepEqual(save(h), checkpoint)
  assert.equal(h.events.length, 2)
  assert.ok(h.order({ op: 'sell', spot: 2, id: t.id }))
  assert.equal(h.light.read('Silver'), 10 + Math.floor((42 + 46) * 0.65))
  assert.equal(h.api.resolveSystem(t.id), undefined)
  const fresh = build(h, 2, 'bolt')
  assert.notEqual(t.id, fresh.id)
  assert.ok(!h.order({ op: 'sell', spot: 2, id: t.id }))
  h.run.dispose()
})
test('two source-specific lenses buff one gun; selling, upgrading and restoring preserve the other source', () => {
  const h = harbor()
  stock(h)
  const gun = build(h, 2, 'bolt'),
    a = build(h, 0, 'lens'),
    b = build(h, 1, 'lens')
  assert.ok(distance(reefs[0], reefs[2]) < emplacements.lens.range[0])
  const owner = h.actor(gun.id)
  assert.equal(owner.read('Power'), 27)
  assert.equal(owner.read('Reach'), 202)
  assert.deepEqual(
    owner.snapshot().effects.map((e) => e.sourceId),
    [a.id, b.id],
  )
  assert.ok(h.order({ op: 'upgrade', id: a.id, spot: a.spot }))
  assert.equal(owner.read('Power'), 31)
  const again = harbor(save(h))
  for (const g of [h, again]) {
    assert.ok(g.order({ op: 'sell', id: b.id, spot: b.spot }))
    assert.equal(g.actor(gun.id).read('Power'), 26)
    assert.equal(g.actor(gun.id).read('Reach'), 194)
    assert.deepEqual(
      g
        .actor(gun.id)
        .snapshot()
        .effects.map((e) => e.sourceId),
      [a.id],
    )
  }
  assert.deepEqual(save(h), save(again))
  h.run.dispose()
  again.run.dispose()
})
test('a concurrent volley locks both reloads but a wreck pays once and leaves no queued target', () => {
  const h = harbor()
  const a = build(h, 0, 'bolt'),
    b = build(h, 2, 'bolt')
  h.start()
  h.tick()
  const vessel = h.state.fleet[0]
  // Isolate a single ship in the overlap, one hit from sinking.
  vessel.d = 235
  assert.equal(h.actor(vessel.id).setBase('Health', 1).status, 'Succeeded')
  assert.deepEqual([h.targets(a)[0]?.id, h.targets(b)[0]?.id], [vessel.id, vessel.id])
  h.tick()
  assert.equal(h.actor(a.id).read('Busy'), 1)
  assert.equal(h.actor(b.id).read('Busy'), 1)
  assert.equal(h.api.resolveSystem(vessel.id), undefined)
  assert.equal(h.state.kills, 1)
  assert.equal(h.light.read('Silver'), 98 - 84 + 3)
  assert.equal(h.events.filter((e) => e.kind === 'sink').length, 1)
  assert.ok(h.targets(a).every((v) => v.id !== vessel.id))
  assert.deepEqual([a.tally, b.tally], [1, 0])
  h.run.dispose()
})
test('a paused forecast executes the same orders as real time, including DoT, without consuming the live state or cues', () => {
  const h = harbor()
  const gun = build(h, 2, 'fire')
  h.start()
  for (let i = 0; i < 89; i++) h.tick()
  assert.ok(h.state.fleet.some((b) => h.actor(b.id).snapshot().tags['Deck.Burning']))
  assert.ok(h.pause())
  const before = save(h),
    events = structuredClone(h.events)
  const bell: Order = { op: 'ring', lane: 'north' }
  const branch = preview(h, bell)
  for (let i = 0; i < 3; i++) assert.deepEqual(preview(h, bell), branch)
  assert.deepEqual(before, save(h))
  assert.deepEqual(events, h.events)
  for (let i = 0; i < 16; i++) h.tick()
  assert.deepEqual(before, save(h))
  assert.ok(h.ring('north'))
  assert.ok(!h.ring('south'))
  assert.ok(h.pause())
  for (let i = 0; i < 60; i++) h.tick()
  assert.equal(h.state.fleet.length, branch.threats)
  assert.equal(h.light.read('Echo'), branch.echo)
  assert.ok(gun.tally > 0)
  h.run.dispose()
})

test('unrecognized orders with a live tower ID can never pass for a sale', () => {
  const h = harbor()
  const tower = build(h, 2, 'bolt')
  const before = save(h)
  for (const command of [
    { op: 'cancel', spot: 2, id: tower.id },
    { op: 'upgrade', spot: 2, id: tower.id, kind: 'lens' },
    { op: 'sell', spot: 2, id: tower.id, lane: 'north' },
    { op: 'sell', id: tower.id, spot: '2' },
    { op: 'build', spot: 3, kind: 'unknown' },
    { op: 'ring', lane: 'east' },
    {},
    null,
  ]) {
    const order = command as Order
    assert.equal(h.order(order), false)
    assert.ok(preview(h, order).reason)
    assert.deepEqual(save(h), before)
    assert.equal(h.events.length, 1)
  }
  h.run.dispose()
})

test('a saved voyage must keep its seed, active fleet and fixed step aligned', () => {
  const h = harbor()
  h.start()
  for (let i = 0; i < 12; i++) h.tick()
  for (const fault of ['wrong seed', 'borrowed actor', 'incomplete step', 'early victory']) {
    const data = save(h)
    const state = data.processors.find((p: { id: string }) => p.id === 'Harbor').state
    if (fault === 'wrong seed') state.seed++
    else if (fault === 'borrowed actor') state.fleet[0].id = h.light.id
    else if (fault === 'incomplete step') state.departure++
    else state.phase = 'victory'
    assert.throws(() => harbor(data), fault)
  }
  for (const seed of [0, 1.5, 1_000_000]) assert.throws(() => harbor(undefined, seed))
  h.run.dispose()
})
