import assert from 'node:assert/strict'
import { test } from 'node:test'
import expected from '../docs/features/interface-intent/p2-expected.json' with { type: 'json' }
import {
  createInterfaceHost,
  type InterfaceConnection,
  type InterfaceSource,
} from 'everlight-engine/interface'
import { Screen } from '../packages/engine/src/ui/index.js'
import { err, issue, ok, type Result } from '../packages/engine/src/result.js'
import { compileScout, scoutSpec } from '../examples/interface-intent/scout.js'
import { createAlertReceiver, openHud } from '../examples/interface-intent/hud.js'
import type { AlertDelivery } from '../examples/interface-intent/hud-alerts.js'

const { views, results, catalog, events } = expected
const scout = views.scout799.id
const market = views.shop20.id

function battle() {
  const published: string[] = []
  const owner = compileScout({ initial: 799, maxHp: 1000, potions: 2 }).open('threshold', {
    publish: (name) => published.push(name),
  })
  let basis = 0
  const source: InterfaceSource = {
    id: scout,
    definition: scoutSpec,
    criterion: views.scout799.criterion,
    actions: Object.fromEntries(
      Object.entries(views.scout799.actions).map(([key, action]) => [
        key,
        { ...action.input, effect: action.effect, requires: key === 'potion' ? 'potions' : 'mana' },
      ]),
    ),
    observe: owner.port.observe,
    events: () => events,
    execute(_subject, id, action, value) {
      assert(owner.port.invoke(id, action, value))
      return { status: 'applied', delivery: 'delivered', commit: owner.port.observe().commit, atUs: 0 }
    },
  }
  const host = createInterfaceHost([source], () => 'S' + basis++)
  host.setPolicy('Ada', {
    [scout]: {
      revision: 1,
      events: true,
      actions: ['potion', 'spell'],
      fields: Object.keys(scoutSpec.fields),
      submit: true,
    },
  })
  return {
    host,
    owner,
    source,
    published,
    close() {
      host.close()
      owner.close()
    },
  }
}

for (const device of ['button', 'Enter', 'pad'] as const) {
  test(
    'P2-C · ' + device + ' drives a real screen once per activation, including the first press',
    (t) => {
      const { host, owner, close, published } = battle()
      t.after(close)
      const screen = new Screen()
      let serial = 0
      const hud = openHud(host.attach('Ada').connection, { screen, inputId: () => 'in-H' + ++serial })
      t.after(hud.close)
      hud.list()
      assert.deepEqual(hud.read(scout), ok(views.scout799))
      assert.equal(hud.frame().ratio, 0.799)
      assert.match(hud.frame().text, /80%.*미달.*30.*40/)
      const send = (down: boolean) =>
        device === 'Enter'
          ? hud.key('Enter', down)
          : device === 'pad'
            ? hud.pad(down)
            : down
              ? hud.button('potion', 1)
              : undefined
      assert.deepEqual(send(true), ok(results.direct))
      if (device !== 'button') assert.equal(send(true), undefined)
      assert.equal(hud.button('potion', 1, true), undefined)
      assert.equal(serial, 1)
      assert.equal(hud.frame().ratio, 0.829)
      assert.match(hud.frame().text, /83%.*달성.*물약 1병/)
      assert.deepEqual(published, ['consumed', 'healed'])
      assert.deepEqual(
        host.attach('Ada').connection.call({
          op: 'run',
          id: scout,
          inputId: 'in-H1',
          basis: 'S0',
          action: 'potion',
          value: 1,
        }),
        ok(results.direct),
      )
      assert.equal(owner.receipts.length, 1)
      send(false)
      assert(send(true)?.ok)
      assert.equal(serial, 2)
      assert.deepEqual(owner.port.observe().values, { hp: 859, maxHp: 1000, mana: 1, potions: 0 })
      assert.equal(screen.press('potion'), false)
      assert.equal(hud.button('potion', 1), undefined)
      assert.deepEqual(published, ['consumed', 'healed', 'consumed', 'healed'])
    },
  )
}

test('P2-C · owner condition crosses the threshold behind unchanged rounded text; read-only has no activation or acknowledgement', (t) => {
  const { host, owner, close } = battle()
  t.after(close)
  const hud = openHud(host.attach('Ada', true).connection, { deliver: () => assert.fail('read-only') })
  hud.list()
  hud.read(scout)
  assert.match(hud.frame().text, /80%.*미달/)
  owner.change(1)
  hud.read(scout)
  assert.match(hud.frame().text, /80%.*달성/)
  assert.equal(hud.frame().ratio, 0.8)
  assert(hud.frame().buttons.every((button) => button.disabled))
  assert.equal(hud.key('Enter', true), undefined)
  assert.equal(hud.receive('Alerts.1.0'), false)
  assert.deepEqual(hud.read(scout, { events: true }), ok(events))
  assert.equal(owner.receipts.length, 0)
  hud.close()
  assert.equal(hud.frame().text, '')
  assert.equal(hud.read(scout).ok, false)
})

test('P2-C · one logical receiver spans reconnect, language and motion changes without replay', (t) => {
  const { host, close, published } = battle()
  t.after(close)
  const deliveries: AlertDelivery[] = []
  const deliver = (delivery: AlertDelivery) => {
    deliveries.push(delivery)
    return true
  }
  const receiver = createAlertReceiver()
  const first = openHud(host.attach('Ada').connection, { receiver, deliver })
  first.list()
  first.read(scout)
  assert(first.receive('Alerts.1.0'))
  first.close()
  const screen = new Screen()
  const second = openHud(host.attach('Ada').connection, { screen, receiver, deliver })
  second.list()
  second.read(scout)
  second.configure({ language: 'en', fontSize: 24, reducedMotion: true, muted: true })
  assert(second.receive('Alerts.1.0'))
  assert(second.receive('Alerts.2.0'))
  assert.equal(second.receive('Alerts.3.0'), false)
  second.read(scout, { events: true })
  assert.deepEqual(
    deliveries.map(({ channel, text, fontSize }) => [channel, text, fontSize]),
    [
      ['caption', '위험', 16],
      ['sound', '위험', 16],
      ['flash', '위험', 16],
      ['caption', 'Danger', 24],
      ['speech', 'Danger', 24],
    ],
  )
  const live = screen.items.find(({ node }) => node.kind === 'text' && node.announce === 'assertive')
  assert.equal(live?.text, 'Danger')
  assert.match(live!.typography!.font, /24px/)
  assert.match(second.frame().text, /Alerts · 2.*Danger/)
  second.configure({ language: 'ko', fontSize: 18, muted: false, reducedMotion: false })
  assert(second.receive('Alerts.2.0'))
  assert.equal(deliveries.length, 5)
  assert.deepEqual(published, [])
  second.close()
})

test('P2-C · retry only the failed channel and never replay a history gap', (t) => {
  const { host, close, source } = battle()
  t.after(close)
  const attempts: string[] = []
  const hud = openHud(host.attach('Ada').connection, {
    deliver({ channel }) {
      attempts.push(channel)
      if (attempts.length === 2) throw Error('device')
      return true
    },
  })
  hud.list()
  hud.read(scout)
  assert.equal(hud.receive('Alerts.1.0'), false)
  assert(hud.receive('Alerts.1.0'))
  assert.deepEqual(attempts, ['caption', 'sound', 'flash', 'sound'])
  source.events = () => ({ ...events, gap: true })
  assert.equal(hud.receive('Alerts.2.0'), false)
  assert.match(hud.frame().text, /이력 일부 누락/)
  assert.equal(attempts.length, 4)
})

test('P2-B · revocation during an alert drops pending paths, text, focus and controls', (t) => {
  const { host, close } = battle()
  t.after(close)
  const session = host.attach('Ada')
  const screen = new Screen()
  const delivered: string[] = []
  const hud = openHud(session.connection, {
    screen,
    deliver({ channel }) {
      delivered.push(channel)
      session.authenticate('Bo')
      return true
    },
  })
  hud.list()
  hud.read(scout)
  assert.equal(hud.receive('Alerts.1.0'), false)
  assert.deepEqual(delivered, ['caption'])
  assert.deepEqual(screen.items, [])
  assert.equal(screen.presentation, undefined)
  assert.equal(hud.receive('Alerts.1.0'), false)
  assert.equal(hud.frame().focus, undefined)
  assert.equal(screen.press('potion'), false)
})

function connection() {
  let epoch = 0
  let listener = () => {}
  let answer: Result<unknown> = ok(catalog.ada)
  let before = () => {}
  const client: InterfaceConnection = {
    call() {
      const reply = answer
      before()
      return reply
    },
    epoch: () => epoch,
    onInvalidate(cb) {
      listener = cb
      return () => {
        listener = () => {}
      }
    },
  }
  return {
    client,
    invalidate() {
      epoch++
      listener()
    },
    respond(data: Result<unknown>, hook = () => {}) {
      answer = data
      before = hook
    },
  }
}

test('P2-A/B · distinguish pending cost from item condition, retain revision order, drop late success and nested error across ABA', () => {
  const { client, respond, invalidate } = connection()
  const hud = openHud(client)
  hud.list()
  respond(ok(views.shop20))
  hud.read(market)
  assert(hud.focus('buy', 2))
  respond(ok(results.pending))
  hud.read(market, { ref: 'R1' })
  assert.match(
    hud.frame().text,
    /조건 달성.*잔액 12코인.*보유 2개.*주문 결과 대기.*8코인 예약.*목표 대기/,
  )
  respond(ok({ ...results.applied, recordRevision: 3 }))
  hud.read(market, { ref: 'R1' })
  respond(ok(results.pending))
  assert.equal(hud.read(market, { ref: 'R1' }).ok, false)
  assert.match(hud.frame().text, /구매 완료.*8코인 사용/)
  respond(ok(views.shop20), invalidate)
  assert.deepEqual(hud.read(market), err(issue('interface.stale', { kind: 'rejection' })))
  assert.equal(hud.frame().text, '')
  respond(ok(catalog.bo))
  hud.list()
  respond(ok(views.bo50))
  hud.read(market)
  assert.equal(hud.frame().text, '재고 6개')
  assert.deepEqual(hud.frame().buttons, [])
  respond(
    err(issue('interface.unavailable', { context: { cash: 12 }, cause: issue('inventory.hidden') })),
    () => {
      invalidate()
      invalidate()
    },
  )
  const answer = hud.read(market)
  assert.deepEqual(answer, err(issue('interface.stale', { kind: 'rejection' })))
  assert.doesNotMatch(JSON.stringify([hud.frame(), answer]), /cash|inventory|12|잔액|구매|보유|주문/)
  hud.close()
})

test('P2-B · an observation failure blocks native writes until a fresh view succeeds', () => {
  const { client, respond } = connection()
  const screen = new Screen()
  const hud = openHud(client, { screen })
  hud.list()
  respond(ok(views.shop20))
  hud.read(market)
  assert(hud.focus('buy', 2))
  respond(err(issue('interface.unavailable')))
  hud.read(market)
  assert.equal(hud.frame().text, '확인 중')
  assert.equal(screen.press('buy'), false)
  respond(ok(views.shop20))
  hud.read(market)
  assert(hud.focus('buy', 1))
  assert.equal(hud.focus('buy', 0), false)
  assert.equal(hud.focus('buy', 4), false)
  hud.close()
})

test('P2-A · native selector and receipt refresh never submit an order, and late paint is dropped', () => {
  const { client, respond, invalidate } = connection()
  const calls: unknown[] = []
  let interrupt = false
  const screen = new Screen({
    paint() {
      if (!interrupt) return
      interrupt = false
      invalidate()
    },
  })
  const hud = openHud(
    {
      ...client,
      call(request) {
        calls.push(request)
        return client.call(request)
      },
    },
    { screen },
  )
  hud.list()
  respond(ok(views.shop20))
  assert(screen.press('target1'))
  assert(screen.press('amount-buy'))
  assert.match(hud.frame().text, /구매 2개/)
  respond(ok(catalog.ada))
  assert(screen.press('catalog'))
  respond(ok(results.pending))
  assert(screen.press('ref1_0'))
  assert.match(hud.frame().text, /주문 결과 대기/)
  respond(ok({ ...results.applied, recordRevision: 3 }))
  assert(screen.press('refresh'))
  assert.match(hud.frame().text, /구매 완료/)
  assert.deepEqual(calls, [
    { op: 'list' },
    { op: 'read', id: market },
    { op: 'list' },
    { op: 'read', id: market, ref: 'R1' },
    { op: 'read', id: market, ref: 'R1' },
  ])
  interrupt = true
  respond(ok(views.shop20))
  assert.deepEqual(hud.read(market), err(issue('interface.stale', { kind: 'rejection' })))
  assert.equal(hud.frame().text, '')
  hud.close()
})

test('P2-A · only the helper can explicitly resolve; no order cost is inferred', () => {
  const { client, respond } = connection()
  const screen = new Screen()
  const hud = openHud(client, { screen })
  hud.list()
  assert.deepEqual(hud.resolve(market, 'R1'), expected.denied)
  respond(ok(catalog.helper))
  hud.list()
  respond(ok({ ...results.helper, recordRevision: 2, status: 'pending' }))
  assert(screen.press('ref0_0'))
  respond(ok(results.helper))
  assert(screen.press('resolve'))
  assert.match(hud.frame().text, /완료/)
  assert.doesNotMatch(hud.frame().text, /코인|구매|재고|보유|수량|예약|달성/)
  hud.close()
})
