import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mountInterfaceHud } from '../examples/interface-intent/hud.js'
import { openExample } from '../examples/interface-intent/live.js'
import { compileScout, mountScoutHud } from '../examples/interface-intent/scout.js'

function player(
  t: TestContext,
  options: Parameters<typeof openExample>[0] = { potions: 2 },
  control = true,
  output?: Parameters<typeof mountInterfaceHud>[1],
) {
  const game = openExample(options)
  const client = game.connect('Ada', control)
  const hud = mountInterfaceHud(client, output)
  t.after(() => {
    hud.close()
    client.close()
    game.close()
  })
  return { game, client, hud, screen: hud.screen }
}

test('P2-C · the original single-player screen consumes an explicit ID just once, then issues new key IDs', (t) => {
  const scout = compileScout({ potions: 3 }).open('keys')
  const hud = mountScoutHud(scout)
  t.after(() => {
    hud.close()
    scout.close()
  })
  assert.ok(hud.screen.key('Tab'))
  assert.ok(hud.screen.key('Enter'))
  assert.equal(scout.receipts.length, 1)
  assert.ok(hud.drink('press', 'button'))
  assert.equal(hud.drink('press', 'pad'), false)
  assert.ok(hud.screen.key('Space'))
  assert.equal(scout.receipts.length, 3)
})

for (const input of ['Enter', 'Space', 'button', 'pad'])
  test('P2-C · one activation across ' + input + ', click and structured replay', (t) => {
    const { game, client, hud, screen } = player(t)
    hud.read('scout')
    assert.ok(hud.keyDown('Tab'))
    hud.keyUp('Tab')
    assert.equal(screen.focused, 'potion')
    assert.equal(game.scout.receipts.length, 0)
    if (input === 'button') {
      const { x, y } = screen.item('potion')!.rect
      assert.ok(screen.pointer('down', x + 1, y + 1))
      assert.ok(screen.pointer('up', x + 1, y + 1))
      assert.equal(screen.pointer('up', x + 1, y + 1), false)
    } else if (input === 'pad') {
      assert.ok(screen.pad({ accept: true }))
      assert.equal(screen.pad({ accept: true }), false)
      screen.pad({})
    } else {
      assert.ok(hud.keyDown(input))
      assert.equal(hud.keyDown(input), false)
      hud.keyUp(input)
    }
    const original = hud.lastInput()
    assert.ok(original?.inputId)
    assert.match(original.inputId, /^in-[a-z0-9]+$/)
    assert.ok(hud.click('potion', original.inputId))
    assert.equal(client.call(original).ok, true)
    assert.deepEqual(client.call({ ...original, action: 'spell' }), {
      ok: false,
      error: { code: 'interface.conflict' },
    })
    assert.equal(screen.item('percent')?.text, '80%')
    assert.equal(screen.item('status')?.text, '달성')
    assert.deepEqual(game.scout.port.observe().values, { hp: 80, maxHp: 100, mana: 1, potions: 1 })
    assert.equal(game.scout.receipts.length, 1)
    hud.settings({ locale: 'en', size: 24, muted: true, reducedMotion: true })
    assert.equal(screen.presentation?.size, 24)
    const button = screen.item('potion')?.node
    assert.ok(button?.kind === 'button' && button.label.includes('Potion'))
    assert.equal(screen.item('status')?.text, 'Met')
    assert.equal(hud.lastInput(), original)
    game.scout.change(-15)
    hud.read('scout')
    assert.equal(screen.item('status')?.text, 'Not met')
    assert.equal(screen.item('percent')?.text, '65%')
    assert.equal(game.scout.receipts.length, 1)
    assert.ok(screen.key('Enter'))
    assert.notEqual(hud.lastInput()?.inputId, original.inputId)
    assert.equal(screen.item('percent')?.text, '95%')
    assert.equal(screen.item('status')?.text, 'Met')
    assert.equal(game.scout.receipts.length, 2)
    const consumed = game.scout.receipts.flatMap((r) => (r.ok ? r.value.outputs.map((o) => o.name) : []))
    assert.deepEqual(consumed, ['consumed', 'healed', 'consumed', 'healed'])
  })

test('P2-C · the rounded read-only display follows the owner across an invisible boundary', (t) => {
  const { game, hud, screen } = player(t, { initial: 799, maxHp: 1000 }, false)
  assert.deepEqual(
    hud
      .list()
      .targets.map((t) => t.id)
      .sort(),
    ['counter', 'scout'],
  )
  assert.ok(screen.press('scout'))
  assert.equal(screen.item('percent')?.text, '80%')
  assert.equal(screen.item('status')?.text, '미달')
  assert.equal(screen.press('potion'), false)
  game.scout.change(1)
  hud.read('scout')
  assert.equal(screen.item('percent')?.text, '80%')
  assert.equal(screen.item('status')?.text, '달성')
  assert.equal(game.scout.receipts.length, 0)
})

test('P2-A/B · a shop request button reads its receipt, and reauthentication clears every surface', (t) => {
  const { game, client, hud, screen } = player(t)
  hud.read('counter')
  assert.ok(screen.press('buy2'))
  assert.ok(screen.press('request0'))
  assert.match(screen.item('receipt')!.text!, /적용/)
  assert.equal(screen.item('cash')?.text, '잔액 12코인')
  assert.equal(screen.item('status')?.text, '달성')
  assert.deepEqual(game.shop.counter.outputs, [2])
  assert.ok(screen.focus('buy'))
  client.authenticate('Bo')
  assert.deepEqual(screen.tree, [])
  assert.equal(screen.focused, undefined)
  assert.equal(screen.presentation, undefined)
  assert.equal(hud.lastInput(), undefined)
  hud.settings({ locale: 'en' })
  hud.read('counter')
  assert.equal(screen.item('stock')?.text, 'Stock 6 items')
  for (const key of ['buy', 'buy2', 'cash', 'items', 'goal', 'receipt', 'request0'])
    assert.equal(screen.item(key), undefined)
  assert.deepEqual(game.shop.counter.outputs, [2])
})

test('P2-C · pure event reads and presentation changes never redeliver active warnings', (t) => {
  const outputs: string[] = []
  const { game, hud, screen } = player(t, {}, true, {
    deliver: ({ key, channel }) => {
      outputs.push(key + ' ' + channel)
    },
  })
  hud.read('scout')
  game.alert()
  const one = hud.events()
  assert.deepEqual(one.events, [{ key: 'Alerts.1.0', kind: 'danger' }])
  assert.deepEqual(outputs, [])
  hud.poll()
  const live = screen.item('alert1')?.node
  assert.ok(live?.kind === 'text' && live.announce === 'assertive')
  hud.settings({ locale: 'en', muted: true, reducedMotion: true })
  game.alert()
  const two = hud.events(one.next)
  assert.deepEqual(two.events, [{ key: 'Alerts.2.0', kind: 'danger' }])
  assert.deepEqual(hud.events(one.next), two)
  hud.poll()
  assert.equal(screen.item('alert2')?.text, 'Danger')
  assert.deepEqual(game.alertCalls, ['Alerts.1.0', 'Alerts.2.0', 'Alerts.1.0'])
  hud.settings({ locale: 'ko', muted: false, reducedMotion: false })
  hud.poll()
  assert.equal(screen.item('alert1'), undefined)
  assert.equal(screen.item('alert2')?.text, '위험')
  const old = screen.item('alert2')?.node
  assert.ok(old?.kind === 'text' && old.announce === undefined)
  assert.deepEqual(outputs, [
    'Alerts.1.0 announce',
    'Alerts.1.0 tone',
    'Alerts.1.0 flash',
    'Alerts.2.0 announce',
  ])
  assert.equal(game.scout.receipts.length, 0)
})

test('P2-C · retry only a confirmed device failure, never an unknown acknowledgement', (t) => {
  const channels: string[] = []
  const { game, hud } = player(t, {}, true, {
    deliver: ({ channel }) => {
      channels.push(channel)
      if (channel === 'tone') throw Error('lost acknowledgement')
      if (channel === 'flash' && channels.length === 3) return false
    },
  })
  hud.read('scout')
  game.alert()
  hud.poll()
  hud.poll()
  hud.poll()
  assert.deepEqual(channels, ['announce', 'tone', 'flash', 'flash'])
})

test('P2-B/C · a change of recipient during warning delivery cancels the remaining output and retries', (t) => {
  const channels: string[] = []
  const { game, hud, client, screen } = player(t, {}, true, {
    deliver: ({ channel }) => {
      channels.push(channel)
      client.authenticate('Bo')
      return false
    },
  })
  hud.read('scout')
  game.alert()
  hud.poll()
  assert.deepEqual(screen.tree, [])
  client.authenticate('Ada')
  hud.read('scout')
  hud.poll()
  assert.deepEqual(channels, ['announce'])
})

test('P2-B · late owner replies and errors cannot overwrite a new spectator screen', (t) => {
  const game = openExample()
  const client = game.connect('Ada', true)
  let intercept = false
  const hud = mountInterfaceHud({
    onReset: client.onReset,
    call(command) {
      const result = client.call(command)
      if (intercept) {
        intercept = false
        client.authenticate('Bo')
        hud.read('counter')
      }
      return result
    },
  })
  t.after(() => {
    hud.close()
    game.close()
  })
  for (const read of [() => hud.read('counter'), () => hud.receipt('absent')]) {
    client.authenticate('Ada')
    hud.read('counter')
    assert.ok(hud.screen.item('cash'))
    intercept = true
    assert.throws(read, /interface.stale/)
    assert.equal(hud.screen.item('cash'), undefined)
    assert.equal(hud.screen.item('error'), undefined)
    assert.equal(hud.screen.item('stock')?.text, '재고 8개')
  }
})

test('P2-C · a lost cursor skips the gap and resumes on the next live warning', (t) => {
  const outputs: string[] = []
  const { game, hud } = player(t, {}, false, {
    deliver: ({ key, channel }) => {
      if (channel === 'announce') outputs.push(key)
    },
  })
  hud.read('scout')
  for (let i = 0; i < 65; i++) game.alert()
  hud.poll()
  assert.deepEqual(outputs, [])
  game.alert()
  hud.poll()
  assert.deepEqual(outputs, ['Alerts.66.0'])
})
