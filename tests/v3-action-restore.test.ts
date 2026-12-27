import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { ui, observeInterface, type UIHost, type Definition } from 'everlight-engine/ui'
import { openInventory } from '../examples/reactive-context/inventory.js'
import { sword } from '../examples/reactive-context/source.js'
import { openExample } from '../examples/interface-intent/live.js'
import { value } from '../examples/interface-intent/shop-network.js'
import { publicPanel } from '../examples/interface-v3/host.js'

function link(doc: Definition, host: UIHost) {
  return value(value(value(ui.compile(doc)).prepare(host, { mode: 'live' })).commit())
}
function connect(t: TestContext, id: string, control: boolean) {
  const game = openExample({ initial: 40, potions: 1 })
  const client = game.connect('Ada', control)
  const owner = observeInterface(client, id)
  const target = value(owner.refresh())
  t.after(() => {
    owner.dispose()
    client.close()
    game.close()
  })
  const host: UIHost = {
    id: crypto.randomUUID(),
    inputs: {
      fields: target.view.fields,
      readOnly: false,
      basis: target.basis ?? '',
      order: '',
      status: '',
      delivery: '',
      condition: '미달',
      ...(id === 'scout' ? { ratio: 0.4, percentage: '40%' } : {}),
    },
    // Deliberately keep the saved button enabled. Only this receiving connection may authorize it.
    allowed: (ref, args) =>
      target.canSubmit &&
      ref.pkg === id &&
      ref.version === 1 &&
      args.basis === target.basis &&
      owner.getSnapshot()?.target === target,
    request: ({ ref, args }) => value(owner.submit(target, ref.id, Number(args.quantity))).receipt,
  }
  return {
    game,
    owner,
    target,
    host,
    count: () => (id === 'scout' ? game.scout.receipts.length : game.shop.counter.outputs.length),
  }
}

for (const [id, action, n] of [
  ['scout', 'potion', 1],
  ['counter', 'buy', 2],
] as const)
  test('P0-B2 JSON ' + action + ' uses only the receiving game and its own grant', (t) => {
    const old = connect(t, id, true)
    const source = publicPanel(old.target)
    const first = link(source, old.host)
    const key = first.read()!.children.find((node) => node.source.part === action + n)!.key
    const held = first.begin(key)!
    const json = value(ui.write(source, 'json'))
    assert.ok(!json.includes(old.host.id!) && !json.includes(old.target.basis!))
    first.dispose()
    const restored = value(ui.read(json, 'json'))
    assert.deepEqual(restored, value(ui.normalize(source)))
    const reader = connect(t, id, false)
    const blocked = link(restored, reader.host)
    t.after(blocked.dispose)
    assert.equal(blocked.dispatch(key, 'activate').ok, false)
    assert.equal(reader.owner.inspect().submissions, 0)
    const fresh = connect(t, id, true)
    const current = link(restored, fresh.host)
    t.after(current.dispose)
    assert.equal(first.release(held), false)
    assert.equal(current.release(held), false)
    assert.deepEqual([old.count(), reader.count(), fresh.count()], [0, 0, 0])
    const token = current.begin(key)!
    assert.equal(current.release(token), true)
    assert.equal(current.release(token), false)
    assert.equal(fresh.owner.inspect().submissions, 1)
    assert.deepEqual([old.count(), reader.count(), fresh.count()], [0, 0, 1])
    if (id === 'scout')
      assert.deepEqual(fresh.game.scout.port.observe().values, {
        hp: 70,
        maxHp: 100,
        potions: 0,
        mana: 1,
      })
    else assert.deepEqual(fresh.game.shop.counter.state(), { items: 2, stock: 6, cash: 12 })
  })

test('P0-B2 the restored bag equips only the receiving inventory’s selected sword', async (t) => {
  const bag = () =>
    openInventory({
      initial: ['play'],
      host: {
        async load(_key, id) {
          return { value: id, release() {} }
        },
      },
    })
  const old = await bag(),
    fresh = await bag()
  t.after(old.dispose)
  t.after(fresh.dispose)
  const source = ui.define({
    kind: 'widget',
    id: 'bag',
    version: 1,
    inputs: { selected: { type: 'string' } },
    effects: { equip: ui.ref('inventory', 'equip', 1) },
    body: ui.control('equip', {
      role: 'button',
      name: '장착',
      outputs: { activate: ui.request('equip', { target: ui.input('selected') }) },
    }),
  })
  const host = (inventory: typeof old, allowed: boolean, selected = sword.id): UIHost => ({
    id: crypto.randomUUID(),
    inputs: { selected },
    allowed: (ref, args) =>
      allowed &&
      ref.pkg === 'inventory' &&
      ref.id === 'equip' &&
      ref.version === 1 &&
      args.target === sword.id,
    request: ({ ref }) => inventory.command(ref.id),
  })
  const before = link(source, host(old, true))
  const key = before.read()!.key
  const pending = before.begin(key)!
  const saved = value(ui.write(source, 'json'))
  before.dispose()
  const restored = value(ui.read(saved, 'json'))
  for (const denied of [host(fresh, false), host(fresh, true, 'removed')]) {
    const session = link(restored, denied)
    assert.equal(session.dispatch(key, 'activate').ok, false)
    session.dispose()
  }
  const view = link(restored, host(fresh, true))
  t.after(view.dispose)
  assert.equal(before.release(pending), false)
  assert.equal(view.release(pending), false)
  assert.deepEqual([old.commands, fresh.commands, old.events, fresh.events], [[], [], [], []])
  const token = view.begin(key)!
  assert.ok(view.release(token))
  assert.equal(view.release(token), false)
  assert.deepEqual(
    [old.commands, fresh.commands, old.events, fresh.events],
    [[], ['equip'], [], [sword.id]],
  )
})
