import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  createCueReceiver,
  judgeGoal,
  pickMarker,
  projectMarkers,
  type InterfaceCall,
} from 'everlight-engine/interface'
import { ui, Screen, observeInterface, sampledRatio } from 'everlight-engine/ui'
import { jsxs } from 'everlight-engine/ui/jsx-runtime'
import { Button, Panel, Text, gameRoot } from '@everlight/game-ui/react'
import { openExample } from '../examples/interface-intent/live.js'
import { attachTools } from '../examples/interface-intent/transport.js'
import { value } from '../examples/interface-intent/shop-network.js'
import {
  mountPublicPanel,
  publicPanel,
  publicMarker,
  reviewReplica,
  type Panel as Group,
} from '../examples/interface-v3/host.js'
import { PublicPanel, usePanel } from '../examples/interface-v3/host-react.js'

type HUD = ReturnType<typeof mountPublicPanel>
const jsx: Group = (key, children) => jsxs('group', { children }, key)

function connect(
  t: TestContext,
  id = 'counter',
  options: Parameters<typeof openExample>[0] = {},
  control = true,
) {
  const game = openExample(options),
    client = game.connect('Ada', control)
  const owner = observeInterface(client, id)
  const initial = value(owner.refresh())
  t.after(() => {
    owner.dispose()
    client.close()
    game.close()
  })
  return { game, client, owner, initial }
}
function open(...args: Parameters<typeof connect>) {
  const observer = connect(...args)
  const hud = mountPublicPanel(observer.owner)
  args[0].after(hud.close)
  return { ...observer, hud }
}
function field(hud: HUD, name: string) {
  return hud.session.read()?.children.find((n) => n.source.part === name)?.props
}

/** Drive React through the existing game reconciler as well as checking the web markup. */
function react(t: TestContext, hud: HUD) {
  const screen = new Screen({ embedded: true, onError: (e) => assert.fail(e.code) })
  const root = gameRoot(screen, { onError: (e) => assert.fail(e.code) })
  let last: ReturnType<HUD['activate']> | undefined
  function View() {
    const frame = usePanel(hud)
    if (!frame) return null
    return createElement(
      Panel,
      { id: 'player', anchor: 'top-left' },
      frame.children.map(({ key, props, source }) => {
        const id = source.part
        if (props.role === 'button')
          return createElement(Button, {
            key,
            id,
            label: String(props.name),
            disabled: !!props.disabled,
            onPress: () => {
              last = hud.activateKey(key)
            },
          })
        return createElement(Text, { id, key, value: String(props.text ?? props.value) })
      }),
    )
  }
  const draw = () => root.render(createElement(View))
  draw()
  t.after(() => root.dispose())
  return {
    draw,
    screen,
    press(action: string, n: number) {
      last = undefined
      assert.ok(screen.press(action + n))
      draw()
      assert.ok(last)
      return last as ReturnType<HUD['activate']>
    },
    html: () => renderToStaticMarkup(createElement(PublicPanel, { panel: hud })),
  }
}

test('P0-A1 · one public value per revision, no rounding of satisfaction or mixing disjoint samples', (t) => {
  const { game, owner, hud, initial } = open(t, 'scout', { initial: 799, maxHp: 1000 })
  const snap = owner.getSnapshot()
  const builds = game.stats().builds
  for (let i = 0; i < 8; i++) {
    assert.equal(value(owner.refresh()), initial)
    assert.equal(owner.getSnapshot(), snap)
  }
  assert.equal(owner.inspect().snapshots, 1)
  assert.equal(owner.inspect().notifications, 0)
  assert.deepEqual(game.stats().builds, builds)
  assert.deepEqual(
    [field(hud, 'health')!.value, field(hud, 'percent')!.text, initial.view.condition],
    [0.799, '80%', false],
  )
  game.scout.change(1)
  const after = value(owner.refresh())
  assert.deepEqual(
    [field(hud, 'health')!.value, field(hud, 'percent')!.text, after.view.condition],
    [0.8, '80%', true],
  )
  const hp = { scope: 'battle/Scout/1', from: 3, through: 6, value: 800 }
  const max = { ...hp, from: 5, through: 10, value: 1000 }
  assert.deepEqual(sampledRatio(hp, max), { ratio: 0.8, from: 5, through: 6 })
  assert.equal(sampledRatio(hp, { ...max, from: 7 }), null)
  assert.equal(sampledRatio(hp, { ...max, scope: 'other' }), null)
})

test('P0-A2,C1 · independently reset function, automatic JSX, React and headless actions agree', (t) => {
  for (const [action, allowed] of [
    ['potion', true],
    ['potion', false],
    ['buy', true],
    ['buy', false],
  ] as const) {
    const buy = action === 'buy',
      id = buy ? 'counter' : 'scout',
      n = buy ? 2 : 1
    const outcomes = []
    for (const path of ['react', 'jsx', 'function', 'headless']) {
      const { game, owner, client } = connect(t, id, { initial: 40, potions: allowed ? 1 : 0 })
      if (buy && !allowed) game.shop.change('emptyStock', 0)
      const target = value(owner.refresh())
      const receipt = (() => {
        if (path !== 'headless') {
          const hud = mountPublicPanel(owner, path === 'jsx' ? jsx : ui.group)
          t.after(hud.close)
          return path === 'react'
            ? react(t, hud).press(action, n).receipt
            : hud.activate(action, n).receipt
        }
        assert.equal(owner.inspect().subscriptions, 0)
        const reply = client.call({
          op: 'run',
          id,
          action,
          value: n,
          inputId: 'in-direct',
          basis: target.basis!,
        })
        assert.ok(reply.ok)
        return reply.value as { status: string }
      })()
      const { view } = value(owner.refresh())
      outcomes.push([
        receipt.status,
        view.condition,
        buy ? game.shop.counter.state() : game.scout.port.observe().values,
        buy ? game.shop.counter.outputs.length : game.scout.receipts.length,
      ])
    }
    for (const outcome of outcomes) assert.deepEqual(outcome, outcomes[0])
    const [status, condition, fields] = outcomes[0]
    assert.equal(status, allowed ? 'applied' : 'rejected')
    assert.equal(condition, buy && allowed)
    assert.deepEqual(
      fields,
      buy
        ? { stock: allowed ? 6 : 0, cash: allowed ? 12 : 20, items: allowed ? 2 : 0 }
        : { hp: allowed ? 70 : 40, maxHp: 100, mana: 1, potions: 0 },
    )
  }
})

test('P0-A3,C1,C4 · one React order feeds two other HUDs, CLI and MCP, with no second debit', async (t) => {
  const { game, owner, client, hud, initial } = open(t)
  const tools = attachTools(client)
  t.after(async () => {
    await tools.close()
  })
  assert.deepEqual(initial.view.goal?.test, { field: 'items', unit: 'item', atLeast: 2 })
  assert.deepEqual(initial.view.actions.buy.value, { type: 'integer', min: 1, max: 3, unit: 'item' })
  assert.deepEqual(ui.normalize(publicPanel(initial)), ui.normalize(publicPanel(initial, jsx)))
  const jsxHud = mountPublicPanel(owner, jsx),
    reactHud = mountPublicPanel(owner)
  t.after(() => {
    jsxHud.close()
    reactHud.close()
  })
  const player = react(t, reactHud)
  const { command, receipt } = player.press('buy', 2)
  for (const view of [hud, jsxHud, reactHud]) {
    assert.equal(field(view, 'receipt')!.text, receipt.ref)
    assert.equal(field(view, 'status')!.text, 'applied')
    assert.equal(field(view, 'cash')!.text, 12)
  }
  assert.match(player.html(), new RegExp(receipt.ref))
  assert.equal(player.screen.item('status')?.text, 'applied')
  const { op, ...args } = command
  assert.equal(op, 'run')
  const replay = await tools.call('everlight.run_interface', args)
  assert.ok(replay.result?.structuredContent?.ok)
  assert.deepEqual(replay.result.structuredContent.value, receipt)
  const cli = await tools.cli(['get', 'interface-request', receipt.ref])
  assert.deepEqual(cli.json.value, receipt)
  const mcp = await tools.call('everlight.get_interface_request', { ref: receipt.ref })
  assert.ok(mcp.result?.structuredContent?.ok)
  assert.deepEqual(mcp.result.structuredContent.value, receipt)
  assert.equal(owner.inspect().submissions, 1)
  assert.deepEqual(game.shop.counter.state(), { stock: 6, cash: 12, items: 2 })
  assert.deepEqual(game.shop.counter.outputs, [2])
})

test('P0-A3 · delegated unknown result survives reconnect, confirmation changes delivery but never pays twice', (t) => {
  const { game, client, owner, hud } = open(t, 'counter', {}, false)
  assert.equal(owner.getSnapshot()?.target.canSubmit, false)
  assert.throws(() => hud.activate('buy', 2))
  assert.equal(owner.inspect().submissions, 0)
  assert.equal(game.shop.counter.state().cash, 20)
  client.close()
  const delegated = openExample({ loseReply: true, failDelivery: true })
  t.after(delegated.close)
  const ref = delegated.delegate()
  const reader = delegated.connect('Ada', false)
  const first = observeInterface(reader, 'counter')
  value(first.refresh())
  assert.equal(value(first.receipt(ref)).status, 'unknown')
  reader.close()
  assert.equal(first.getSnapshot(), null)
  const next = delegated.connect('Ada', false)
  const store = observeInterface(next, 'counter')
  value(store.refresh())
  const view = mountPublicPanel(store)
  t.after(() => {
    view.close()
    store.dispose()
    first.dispose()
  })
  assert.equal(field(view, 'status')!.text, 'unknown')
  const helper = delegated.connect('helper', true)
  assert.ok(helper.call({ op: 'confirm', ref }).ok)
  value(store.refresh())
  assert.deepEqual(
    [field(view, 'status')!.text, field(view, 'delivery')!.text, field(view, 'receipt')!.text],
    ['applied', 'failed', ref],
  )
  assert.equal(delegated.stats().confirmations, 1)
  assert.deepEqual(delegated.shop.counter.outputs, [2])
  assert.equal(delegated.shop.counter.state().cash, 12)
})

test('P0-A4,D3 · transient errors freeze writes, revocation drops held input, delayed output and subscriptions', (t) => {
  const { owner, client, hud, game } = open(t)
  let failing = false
  const store = observeInterface(
    {
      onReset: client.onReset,
      call: (cmd: InterfaceCall) =>
        failing ? { ok: false, error: { code: 'interface.temporary' } } : client.call(cmd),
    },
    'counter',
  )
  const initial = value(store.refresh())
  failing = true
  assert.ok(!store.refresh().ok)
  assert.equal(store.getSnapshot()?.stale, true)
  assert.equal(store.getSnapshot()?.target, initial)
  assert.equal(store.submit(initial, 'buy', 2).ok, false)
  failing = false
  value(store.refresh())
  assert.equal(store.getSnapshot()?.stale, false)
  const twin = open(t)
  const token = hud.session.begin('counter/body/buy2')!
  assert.ok(token)
  const prior = client.defer({ op: 'get', id: 'counter' })
  const bad = client.defer({ op: 'request', ref: 'missing' })
  const app = react(t, hud)
  client.authenticate('Bo')
  assert.equal(prior(), undefined)
  assert.equal(bad(), undefined)
  assert.equal(owner.getSnapshot(), null)
  assert.equal(store.getSnapshot(), null)
  assert.equal(hud.session.read(), null)
  assert.equal(hud.session.release(token), false)
  assert.equal(hud.session.inspect().pending, 0)
  assert.equal(owner.inspect().subscriptions, 0)
  assert.equal(app.html(), '')
  const restricted = value(owner.refresh())
  assert.deepEqual(Object.keys(restricted.view.fields), ['stock'])
  assert.deepEqual(restricted.requests, [])
  assert.equal(restricted.canSubmit, false)
  const bo = mountPublicPanel(owner)
  assert.equal(field(bo, 'cash'), undefined)
  assert.equal(field(bo, 'buy2'), undefined)
  bo.close()
  store.dispose()
  client.authenticate('Ada')
  const restored = value(owner.refresh())
  assert.notEqual(restored.basis, initial.basis)
  const next = mountPublicPanel(owner)
  const { receipt } = next.activate('buy', 2)
  const late = client.defer({ op: 'request', ref: receipt.ref })
  client.authenticate('Ada')
  assert.equal(late(), undefined)
  assert.equal(next.session.read(), null)
  assert.equal(owner.inspect().subscriptions, 0)
  next.close()
  value(owner.refresh())
  assert.equal(value(owner.receipt(receipt.ref)).status, 'applied')
  assert.equal(twin.owner.receipt(receipt.ref).ok, false)
  assert.equal(twin.owner.inspect().submissions, 0)
  const notices = owner.inspect().notifications
  owner.dispose()
  assert.equal(owner.refresh().ok, false)
  assert.equal(owner.inspect().notifications, notices)
  assert.equal(twin.game.shop.counter.state().cash, 20)
  assert.equal(game.shop.counter.state().cash, 12)
  assert.equal(field(twin.hud, 'cash')!.text, 20)
})

test('P0-C4 · two public event identities, one retry and no reissue on re-render', async (t) => {
  const { game, owner, client, initial, hud } = open(t, 'scout')
  assert.deepEqual(initial.view.goal?.test, { ratio: ['hp', 'maxHp'], atLeast: 0.8 })
  assert.equal(initial.view.actions.potion.value.unit, 'bottle')
  const tools = attachTools(client)
  t.after(async () => {
    await tools.close()
  })
  game.alert()
  game.alert()
  assert.deepEqual(game.alertCalls, ['Alerts.1.0', 'Alerts.2.0', 'Alerts.1.0'])
  const events = value(owner.consume())
  assert.equal(events.length, 2)
  const page = await tools.cli(['get', 'interface-event', 'scout', '--after', initial.eventCursor!])
  const mcp = await tools.call('everlight.get_interface_event', {
    id: 'scout',
    after: initial.eventCursor!,
  })
  assert.deepEqual(page.json.value.events, events)
  assert.ok(mcp.result?.structuredContent?.ok)
  assert.deepEqual(mcp.result.structuredContent.value, page.json.value)
  const receive = createCueReceiver(),
    routes: string[] = []
  for (const { key } of [...events, events[0]]) {
    assert.ok(
      receive(
        'Ada',
        key,
        { muted: true, reducedMotion: true },
        () => true,
        (route) => {
          routes.push(route)
          return true
        },
      ),
    )
  }
  assert.deepEqual(routes, ['caption', 'speech', 'caption', 'speech'])
  hud.language('en')
  assert.equal(field(hud, 'condition')!.text, 'missed')
  assert.deepEqual(value(owner.consume()), [])
})

test('P0-A2,P2-4 · approval, queued damage and the difference between reaching and holding a goal', (t) => {
  const { game, owner, hud, initial } = open(t, 'scout', { initial: 50, potions: 2 })
  const { scout } = game
  const spell = scout.propose('spell')
  assert.ok(spell.approve('Ada'))
  assert.equal(spell.submit('Helper', 'cast').status, 'rejected')
  assert.deepEqual(scout.preview('spell').required, { mana: 1 })
  const old = scout.propose('potion')
  assert.equal(old.forecast.hp, 80)
  assert.ok(old.approve('Ada'))
  assert.equal(old.submit('Helper', 'old').status, 'accepted')
  scout.queueDamage(15)
  assert.equal(scout.preview('potion').hp, 65)
  assert.equal(old.commit('old').status, 'rejected')
  assert.equal(scout.receipts.length, 0)
  const preview = value(ui.compile(publicPanel(initial)))
  assert.equal(preview.prepare({ inputs: {} }, { mode: 'prediction' }).ok, false)
  assert.deepEqual(scout.port.observe().values, { hp: 50, maxHp: 100, mana: 1, potions: 2 })
  assert.equal(field(hud, 'hp')!.text, 50)
  scout.queueDamage()
  const valid = scout.propose('potion')
  assert.ok(valid.approve('Ada'))
  assert.equal(valid.submit('Helper', 'fresh').status, 'accepted')
  assert.equal(valid.commit('fresh').status, 'applied')
  assert.equal(valid.commit('fresh').status, 'applied')
  const after = value(owner.refresh())
  assert.equal(field(hud, 'hp')!.text, 80)
  assert.equal(field(hud, 'potions')!.text, 1)
  assert.equal(scout.receipts.length, 1)
  scout.change(-10, 1)
  const end = value(owner.refresh())
  assert.equal(field(hud, 'hp')!.text, 70)
  const samples = [initial, after, end].map(({ view }) => ({
    ...view.source,
    condition: view.condition,
  }))
  assert.equal(judgeGoal('reach', samples, 1_000_000, true), 'met')
  assert.equal(judgeGoal('at', samples, 1_000_000, true), 'missed')
})

test('P2-3 · reverse replay distinguishes delayed samples, actual effect, goal and missing evidence', (t) => {
  const { game, hud, owner } = open(t)
  const { receipt } = hud.activate('buy', 2)
  const evidence = { receipt, condition: owner.getSnapshot()!.target.view.condition }
  const log = [0, 20_000, 50_000].map((timeUs) => game.shop.counter.poll(timeUs))
  const before = game.shop.stamp()
  const history = log.toReversed().map((s) => reviewReplica(s, evidence))
  assert.deepEqual(
    history.map((h) => [h.timeUs, h.sampleUs, h.items, h.cash]),
    [
      [50000, 50000, 2, 12],
      [20000, 0, 0, 12],
      [0, 0, 0, 12],
    ],
  )
  assert.ok(history.every((h) => h.appliedUs === 0 && h.condition === true && h.status === 'applied'))
  const unknown = reviewReplica({ cash: 12, items: 0, timeUs: 20_000 })
  assert.equal(unknown.sampleUs, '확인 불가')
  assert.equal(unknown.condition, '확인 불가')
  assert.deepEqual(game.shop.stamp(), before)
  assert.deepEqual(game.shop.counter.outputs, [2])
  assert.equal(owner.inspect().submissions, 1)
  assert.deepEqual(game.alertCalls, [])
})

test('P5 joint · project only authorized HUD samples, count below 20% before rounding', (t) => {
  const low = open(t, 'scout', { initial: 10 }),
    high = open(t, 'scout', { initial: 100 })
  const viewport = { left: 0, top: 0, width: 1920, height: 1080 }
  const frame = (depth = 1, occluded = false) =>
    projectMarkers(
      [
        publicMarker(low.owner, 'one', [0, 0, 0.5, depth], occluded),
        publicMarker(high.owner, 'two', [0.5, 0, 0.5, 1]),
      ],
      viewport,
    )
  const first = frame()
  assert.deepEqual([first.total, first.below], [2, 1])
  const picked = pickMarker(first, 960, 540, 2)!
  assert.equal(picked.basis, low.initial.basis)
  assert.equal(picked.target, low.initial.view.source.target)
  assert.equal(picked.ratio, field(low.hud, 'health')!.value)
  assert.equal(pickMarker(frame(-1), 960, 540, 2), undefined)
  assert.equal(pickMarker(frame(1, true), 960, 540, 2), undefined)
  low.client.authenticate('Bo')
  assert.equal(low.hud.session.read(), null)
  assert.deepEqual([frame().total, frame().below], [1, 0])
  assert.equal(pickMarker(frame(), 960, 540, 2), undefined)
  assert.equal(high.owner.inspect().submissions, 0)
})
