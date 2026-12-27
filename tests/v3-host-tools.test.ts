import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { ui, observeInterface } from 'everlight-engine/ui'
import { editDocument } from 'everlight-engine/ui/authoring'
import { createDelegationHost, projectMarkers, pickMarker } from 'everlight-engine/interface'
import { layoutFrame } from '@everlight/game-ui/portable'
import { openExample } from '../examples/interface-intent/live.js'
import { attachTools } from '../examples/interface-intent/transport.js'
import { openCounter, value } from '../examples/interface-intent/shop-network.js'
import { shopGrant, inspectPurchase, executePurchase } from '../examples/interface-intent/shop-grant.js'
import { catalog } from '../examples/interface-v3/fleet.js'
import { openDesk, purchaseDesk, connectMarkerInspection } from '../examples/interface-v3/host-tools.js'
import { mountPublicPanel, publicMarker } from '../examples/interface-v3/host.js'

function market(t: TestContext, target: string, n = 1) {
  const counter = openCounter()
  t.after(counter.close)
  const host = createDelegationHost(shopGrant(inspectPurchase(counter), { lineage: target }))
  if (n === 1) value(host.edit('Ada', { revision: 3, replace: { quantity: 1 } }))
  function approve() {
    const ticket = host.review('Ada', 'P2')!
    assert.ok(host.approve('Ada', ticket))
    return { target, host, ticket }
  }
  const offer = approve()
  return {
    counter,
    host,
    offer,
    approve,
    async settle() {
      const orders = host.read().orders
      assert.equal(orders.length, 1)
      assert.equal(
        await host.commit('helper', orders[0].id, (order, cost) =>
          executePurchase(counter, order, cost),
        ),
        'applied',
      )
    },
  }
}
const key = 'purchaseDesk/desk/buy'
test('P0-D2 real approval withdrawal and target changes cancel a held purchase without retargeting', async (t) => {
  const north = market(t, 'north'),
    south = market(t, 'south')
  const desk = openDesk(purchaseDesk, north.offer)
  t.after(desk.session.dispose)
  const one = desk.session.begin(key)!
  assert.ok(one)
  desk.select(south.offer)
  assert.equal(desk.session.release(one), false)
  const two = desk.session.begin(key)!
  assert.ok(two)
  desk.select(north.offer)
  desk.select(south.offer)
  assert.equal(desk.session.release(two), false)
  const three = desk.session.begin(key)!
  assert.ok(three)
  assert.ok(south.host.revoke('Ada'))
  assert.equal(desk.session.release(three), false)
  assert.equal(desk.session.inspect().requests, 0)
  for (const m of [north, south]) {
    assert.equal(m.host.read().requests, 0)
    assert.deepEqual(m.counter.state(), { stock: 8, cash: 20, items: 0 })
  }
  desk.select(north.offer)
  const fresh = desk.session.begin(key)!
  assert.ok(desk.session.release(fresh))
  assert.equal(desk.session.release(fresh), false)
  await north.settle()
  assert.deepEqual(north.counter.outputs, [1])
  assert.deepEqual(south.counter.outputs, [])
})

test('P1-4 comparison, placement edits and reopen retain the same approval until the actual quantity changes', async (t) => {
  const { host, offer, approve, counter, settle } = market(t, 'north', 2)
  const editor = value(
    editDocument(purchaseDesk, { catalog, allowed: (cmd) => cmd.scope === 'placement' }),
  )
  const baseline = host.read()
  const apply = (baseRevision: number, before: number, after: number) =>
    editor.apply({
      commandId: 'move' + after,
      baseRevision,
      scope: 'placement',
      document: purchaseDesk.id,
      path: ['placements', 'world', 'overrides', 'width'],
      before,
      after,
    })
  value(apply(0, 120, 96))
  const source = editor.read().source
  assert.equal(source.placements![3].overrides!.width, 96)
  assert.equal(apply(0, 120, 80).ok, false)
  assert.equal(editor.read().source, source)
  const stored = value(ui.write(source, 'json'))
  assert.ok(!stored.includes(offer.ticket.execution))
  const doc = value(ui.read(stored, 'json'))
  const desk = openDesk(doc, offer)
  t.after(desk.session.dispose)
  assert.equal(
    layoutFrame(desk.session.read(), 480, 400).items.filter((x) => x.role === 'meter').length,
    2,
  )
  assert.equal(host.review('Ada', 'P2'), offer.ticket)
  assert.deepEqual(host.read(), baseline)
  const held = desk.session.begin(key)!
  assert.ok(held)
  value(host.edit('Ada', { revision: 3, replace: { quantity: 1 } }))
  assert.equal(desk.session.release(held), false)
  assert.equal(host.read().requests, 0)
  assert.equal(host.read().plans[0].approved, false)
  assert.deepEqual(counter.outputs, [])
  desk.select(approve())
  assert.ok(desk.session.release(desk.session.begin(key)!))
  await settle()
  assert.deepEqual(counter.outputs, [1])
  assert.equal(host.read().spent.coin, 4)
})

test('P2-2 actual CLI, HUD, projected marker and explicitly linked inspector use one public observation', async (t) => {
  const game = openExample({ initial: 50 }),
    client = game.connect('Ada', true)
  const owner = observeInterface(client, 'scout')
  const observation = value(owner.refresh())
  const hud = mountPublicPanel(owner)
  const tool = connectMarkerInspection(owner)
  const transport = attachTools(client)
  t.after(async () => {
    tool.close()
    hud.close()
    owner.dispose()
    client.close()
    game.close()
    await transport.close()
  })
  const viewport = { left: 0, top: 0, width: 1920, height: 1080 }
  const hit = (w = 1, hidden = false) =>
    pickMarker(
      projectMarkers([publicMarker(owner, 'scout', [0, 0, 0.5, w], hidden)], viewport),
      960,
      540,
      1,
    )
  const cli = async () => {
    const result = await transport.cli(['get', 'interface', 'scout'])
    assert.equal(result.code, 0)
    return result.json.value
  }
  const point = hit()!
  const target = await cli()
  assert.deepEqual(target, observation)
  assert.equal(point.basis, target.basis)
  assert.equal(tool.read(), null)
  assert.ok(tool.select(point))
  assert.equal(tool.read()!.children[0].props.text, target.view.source.target)
  const hp = hud.session.read()!.children.find((n) => n.source.part === 'hp')!.props.text
  assert.equal(tool.read()!.children[1].props.text, hp)
  for (const blocked of [hit(-1), hit(1, true)]) {
    assert.equal(blocked, undefined)
    assert.equal(tool.select(blocked), false)
    assert.equal(tool.read(), null)
  }
  assert.deepEqual(await cli(), target)
  assert.ok(tool.select(point))
  game.scout.change(1)
  value(owner.refresh())
  assert.equal(tool.read(), null)
  assert.equal(tool.select(point), false)
  assert.ok(tool.select(hit()))
  client.authenticate('Bo')
  assert.equal(tool.read(), null)
  assert.equal(tool.select(point), false)
  assert.equal(owner.inspect().submissions, 0)
})
