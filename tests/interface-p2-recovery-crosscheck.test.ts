import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { judgeGoal } from 'everlight-engine/interface'
import { mountInterfaceHud } from '../examples/interface-intent/hud.js'
import { openExample } from '../examples/interface-intent/live.js'
import { attachTools } from '../examples/interface-intent/transport.js'

function connectScout(t: TestContext, control: boolean) {
  const game = openExample({ potions: 1 })
  const client = game.connect('Ada', control)
  const tools = attachTools(client)
  const delivered: string[] = []
  const hud = mountInterfaceHud(client, {
    deliver({ key, channel, text }) {
      delivered.push([key, channel, text].join(' '))
    },
  })
  t.after(async () => {
    hud.close()
    client.close()
    await tools.close()
    game.close()
  })
  async function cli(...args: string[]) {
    const { code, json } = await tools.cli(args)
    assert.equal(code, 0)
    assert.equal(json.ok, true)
    return json.value
  }
  async function mcp(name: string, args: Record<string, unknown>) {
    const { result } = await tools.call('everlight.' + name, args)
    assert.ok(result?.structuredContent?.ok && !result.isError)
    assert.ok(result.content?.length === 1 && result.content[0].type === 'text')
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    return result.structuredContent.value
  }
  return { game, hud, delivered, cli, mcp }
}

test('P2 05 · one bottle across HUD, CLI and MCP, then an empty-resource refusal', async (t) => {
  const { game, hud, cli, mcp } = connectScout(t, true)
  // Use the fixture's quantities and integer threshold, independent of the engine predicate.
  async function observe(commit: number, timeUs: number, hp: number, bottles: number) {
    const current = hud.read('scout')
    assert.deepEqual(await cli('get', 'interface', 'scout'), current)
    assert.deepEqual(await mcp('get_interface', { id: 'scout' }), current)
    const { view } = current
    assert.deepEqual(view.source, {
      run: 'battle',
      generation: 1,
      target: 'Scout',
      clock: 'battle',
      commit,
      timeUs,
      subject: 'Ada',
      revision: 1,
    })
    assert.deepEqual(view.fields, {
      hp: { value: hp, meaning: 'health', unit: 'point' },
      maxHp: { value: 100, meaning: 'health', unit: 'point' },
      mana: { value: 1, meaning: 'mana', unit: 'point' },
      potions: { value: bottles, meaning: 'potion', unit: 'bottle' },
    })
    assert.deepEqual(view.goal, {
      id: 'recover',
      version: 1,
      test: { ratio: ['hp', 'maxHp'], atLeast: 0.8 },
    })
    assert.equal(view.condition, hp >= 80)
    assert.equal(hud.screen.item('status')?.text, hp >= 80 ? '달성' : '미달')
    assert.equal(hud.screen.item('potions')?.text, '물약 ' + bottles + '병')
    assert.deepEqual(view.actions, {
      potion: {
        value: { type: 'integer', min: 1, max: 1, unit: 'bottle' },
        effects: ['potions.consume', 'hp.add', 'consumed.emit', 'healed.emit'],
        availability: bottles ? 'ready' : 'insufficient',
      },
      spell: {
        value: { type: 'integer', min: 1, max: 1, unit: 'point' },
        effects: ['mana.consume', 'hp.add', 'consumed.emit', 'healed.emit'],
        availability: 'ready',
      },
    })
    return current
  }
  const before = await observe(0, 0, 50, 1)
  assert.deepEqual(before.requests, [])
  assert.ok(hud.screen.focus('potion') && hud.screen.key('Space'))
  const input = hud.lastInput()
  assert.ok(input && input.action === 'potion' && input.value === 1 && input.basis === before.basis)
  const healed = await observe(1, 0, 50 + 30, 1 - 1)
  assert.equal(healed.requests.length, 1)
  const applied = hud.receipt(healed.requests[0])
  const order = {
    id: 'scout',
    action: 'potion',
    value: 1,
    unit: 'bottle',
    accepted: true,
    resultRevision: 0,
  }
  assert.deepEqual(applied, {
    ...order,
    ref: healed.requests[0],
    status: 'applied',
    delivery: 'delivered',
    effectAt: { commit: 1, timeUs: 0 },
  })
  // A redelivery still resolves to the first receipt even though the resource is now empty.
  assert.deepEqual(
    await cli(
      'run',
      'interface',
      'scout',
      '--action',
      'potion',
      '--value',
      '1',
      '--input-id',
      input.inputId,
      '--basis',
      input.basis,
    ),
    applied,
  )
  assert.deepEqual(await mcp('get_interface_request', { ref: applied.ref }), applied)
  assert.equal(hud.screen.press('potion'), false)
  assert.ok(healed.basis)
  const rejected = await mcp('run_interface', {
    id: 'scout',
    action: 'potion',
    value: 1,
    inputId: 'in-empty',
    basis: healed.basis,
  })
  const [first, second] = hud.read('scout').requests
  assert.equal(first, applied.ref)
  assert.ok(second && second !== first)
  assert.deepEqual(rejected, {
    ...order,
    ref: second,
    status: 'rejected',
    delivery: 'none',
    reason: 'empty',
  })
  assert.deepEqual(await cli('get', 'interface-request', second), rejected)
  assert.deepEqual(hud.receipt(second), rejected)
  assert.equal(hud.screen.item('receipt')?.text, '물약 1병 · 거절 · empty')
  assert.deepEqual(hud.read('scout').view, healed.view)
  game.scout.change(-10, 1)
  const deadline = await observe(2, 1_000_000, 50 + 30 - 10, 0)
  assert.deepEqual(deadline.requests, [first, second])
  const samples = [before, healed, deadline].map(({ view }) => ({
    ...view.source,
    condition: view.condition,
  }))
  const peak = Math.max(
    before.view.fields.hp.value,
    healed.view.fields.hp.value,
    deadline.view.fields.hp.value,
  )
  assert.equal(judgeGoal('reach', samples, 1_000_000, true), peak >= 80 ? 'met' : 'missed')
  assert.equal(
    judgeGoal('at', samples, 1_000_000, true),
    deadline.view.fields.hp.value >= 80 ? 'met' : 'missed',
  )
  assert.equal(game.stats().submissions, 2)
  assert.equal(game.scout.receipts.length, 2)
  assert.deepEqual(
    game.scout.receipts.flatMap((r) =>
      r.ok ? r.value.outputs.map(({ name, value }) => [name, value]) : [],
    ),
    [
      ['consumed', 0],
      ['healed', 80],
    ],
  )
})

test('P2 05 · read-only event pages preserve keys while sound and motion fall back independently', async (t) => {
  const { game, hud, delivered, cli, mcp } = connectScout(t, false)
  const initial = hud.read('scout')
  assert.ok(initial.eventCursor && !initial.canSubmit)
  async function compare(after: string, keys: string[]) {
    const page = hud.events(after)
    assert.deepEqual(
      page.events,
      keys.map((key) => ({ key, kind: 'danger' })),
    )
    assert.deepEqual(await cli('get', 'interface-event', 'scout', '--after', after), page)
    assert.deepEqual(await mcp('get_interface_event', { id: 'scout', after }), page)
    return page.next
  }
  const one = 'Alerts.1.0',
    two = 'Alerts.2.0'
  hud.settings({ muted: true })
  game.alert()
  const first = await compare(initial.eventCursor, [one])
  assert.deepEqual(delivered, [])
  hud.poll()
  assert.deepEqual(delivered, [one + ' announce 위험', one + ' flash 위험'])
  hud.settings({ locale: 'en', size: 24, muted: false, reducedMotion: true })
  game.alert()
  const second = await compare(first, [two])
  assert.equal(await compare(initial.eventCursor, [one, two]), second)
  assert.equal(delivered.length, 2)
  hud.poll()
  const live = hud.screen.item('alert2')?.node
  assert.ok(live?.kind === 'text' && live.announce === 'assertive' && live.value === 'Danger')
  hud.settings({ locale: 'ko', reducedMotion: false })
  hud.poll()
  const translated = hud.screen.item('alert2')?.node
  assert.ok(translated?.kind === 'text' && !translated.announce && translated.value === '위험')
  assert.equal(await compare(second, []), second)
  assert.deepEqual(game.alertCalls, [one, two, one])
  assert.deepEqual(delivered, [
    one + ' announce 위험',
    one + ' flash 위험',
    two + ' announce Danger',
    two + ' tone Danger',
  ])
  assert.deepEqual(hud.read('scout'), { ...initial, eventCursor: second })
  assert.equal(game.stats().submissions, 0)
  assert.deepEqual(game.scout.receipts, [])
})
