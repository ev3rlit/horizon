import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { PublicReceipt } from 'everlight-engine/interface'
import { mountInterfaceHud } from '../examples/interface-intent/hud.js'
import { openExample } from '../examples/interface-intent/live.js'
import { attachTools } from '../examples/interface-intent/transport.js'

// The fixture sells from a stock of eight for four coins per item. Derive the
// expected transfer without using the implementation's price, goal or ledger.
function transfer(quantity: number) {
  return { stock: 8 - quantity, cash: 20 - 4 * quantity, items: quantity }
}

function connect(t: TestContext, control: boolean) {
  const game = openExample({ loseReply: !control })
  const client = game.connect('Ada', control)
  const hud = mountInterfaceHud(client)
  let tools = attachTools(client)
  t.after(async () => {
    hud.close()
    await tools.close()
    client.close()
    game.close()
  })

  async function compare(ref?: string) {
    const item = ref ? 'interface-request' : 'interface'
    const model = ref ? hud.receipt(ref) : hud.read('counter')
    const cli = await tools.cli(['get', item, ref ?? 'counter'])
    const { result } = ref
      ? await tools.call('everlight.get_interface_request', { ref })
      : await tools.call('everlight.get_interface', { id: 'counter' })
    assert.equal(cli.code, 0)
    assert.deepEqual(cli.json.value, model)
    assert.equal(result?.isError, false)
    assert.deepEqual(result.structuredContent, { ok: true, value: model })
    assert.ok(result.content?.length === 1 && result.content[0].type === 'text')
    assert.deepEqual(JSON.parse(result.content[0].text), { ok: true, value: model })
  }

  async function switchToBo() {
    client.authenticate('Bo')
    await tools.close()
    tools = attachTools(client)
    return tools
  }
  return { game, client, hud, compare, switchToBo }
}

test('P2 05 · all three receipts separate one supply, public credit refusal and private inventory refusal', async (t) => {
  const { game, hud, compare } = connect(t, true)
  const { counter } = game.shop
  const refs: string[] = []
  const paid = 3
  const after = transfer(paid)
  const initial = hud.read('counter')
  assert.deepEqual(initial.view.actions.buy.value, { type: 'integer', min: 1, max: 3, unit: 'item' })
  assert.deepEqual(counter.state(), transfer(0))
  await compare()

  async function buy(quantity: number, reason?: string) {
    assert.equal(hud.screen.press(quantity === 1 ? 'buy' : 'buy' + quantity), true)
    const target = hud.read('counter')
    const ref = target.requests[refs.length]
    assert.ok(ref && !refs.includes(ref))
    refs.push(ref)
    assert.deepEqual(target.requests, refs)
    const expected: PublicReceipt = {
      ref,
      id: 'counter',
      action: 'buy',
      value: quantity,
      unit: 'item',
      accepted: true,
      resultRevision: 0,
      ...(reason
        ? { status: 'rejected', delivery: 'none', reason }
        : { status: 'applied', delivery: 'delivered', effectAt: { commit: 1, timeUs: 0 } }),
    }
    assert.deepEqual(hud.receipt(ref), expected)
    await compare(ref)
    assert.equal(
      hud.screen.item('receipt')?.text,
      reason
        ? '구매 ' + quantity + '개 · 거절 · ' + reason
        : '구매 ' + quantity + '개 · 적용 · 전달 완료',
    )
    assert.deepEqual(counter.outputs, [paid])
    assert.equal(game.stats().submissions, refs.length)
  }

  await buy(paid)
  await compare()
  const { fields, condition, actions } = hud.read('counter').view
  assert.deepEqual(fields, {
    stock: { value: after.stock, meaning: 'available', unit: 'item' },
    cash: { value: after.cash, meaning: 'balance', unit: 'coin' },
    items: { value: after.items, meaning: 'owned', unit: 'item' },
  })
  assert.equal(condition, after.items >= 2)
  assert.equal(actions.buy.availability, 'unknown')
  await buy(3, 'supply.insufficient')
  assert.deepEqual(counter.state(), after)
  game.shop.change('emptyStock', 0)
  hud.read('counter')
  await buy(1, 'network.actionRejected')
  assert.deepEqual(counter.state(), { ...after, stock: 0 })
  assert.equal(hud.receipt(refs[0]).status, 'applied')
})

test('P2 05 · switching a read-only player hides the pending purchase without settling or consuming it', async (t) => {
  const { game, client, hud, compare, switchToBo } = connect(t, false)
  const ref = game.delegate()
  const order = game.shop.propose()
  const { counter } = game.shop
  const snapshot = () => ({
    report: order.report(),
    state: counter.state(),
    outputs: counter.outputs,
    epoch: counter.epoch,
    submissions: game.stats().submissions,
    confirmations: game.stats().confirmations,
  })
  const before = structuredClone(snapshot())
  const { ledger, evaluation } = before.report
  assert.deepEqual(before.state, transfer(2))
  assert.deepEqual(before.outputs, [2])
  assert.deepEqual([before.submissions, before.confirmations], [0, 0])
  assert.deepEqual(
    [ledger.status, ledger.requests, ledger.reserved.coin, ledger.spent.coin],
    ['unknown', 1, 20 - transfer(2).cash, 0],
  )
  assert.deepEqual([evaluation.goal, evaluation.verdict], ['met', 'pending'])
  await compare()
  assert.equal(hud.screen.press('buy2'), false)
  await compare(ref)
  assert.equal(hud.screen.item('receipt')?.text, '구매 2개 · 확인 중')
  assert.deepEqual(snapshot(), before)

  const late = client.defer({ op: 'request', ref })
  const bo = await switchToBo()
  assert.equal(late(), undefined)
  await compare()
  const target = hud.read('counter')
  assert.deepEqual(target, {
    view: {
      id: 'counter',
      source: {
        run: 'Shop',
        generation: 4,
        target: 'Counter',
        clock: 'shop',
        commit: 1,
        timeUs: 0,
        subject: 'Bo',
        revision: 1,
      },
      fields: { stock: { value: transfer(2).stock, meaning: 'available', unit: 'item' } },
      actions: {},
      condition: null,
    },
    requests: [],
    canSubmit: false,
  })
  for (const id of ['buy', 'buy2', 'buy3', 'receipt', 'request0', 'items', 'cash', 'goal'])
    assert.equal(hud.screen.item(id), undefined)

  // An existing but hidden order must be indistinguishable from an absent one.
  const errors = []
  for (const id of [ref, 'not-an-order']) {
    assert.throws(() => hud.receipt(id), /interface.unavailable/)
    assert.equal(hud.screen.item('error')?.text, 'interface.unavailable')
    const cli = await bo.cli(['get', 'interface-request', id])
    const { result } = await bo.call('everlight.get_interface_request', { ref: id })
    assert.equal(cli.code, 1)
    assert.equal(cli.json.error.code, 'interface.unavailable')
    assert.equal(result?.isError, true)
    assert.deepEqual(result.structuredContent, { ok: false, error: { code: 'interface.unavailable' } })
    assert.ok(result.content?.length === 1 && result.content[0].type === 'text')
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    errors.push({ cli: cli.json.error, mcp: result, hud: hud.screen.item('error')?.text })
  }
  assert.deepEqual(errors[0], errors[1])
  assert.deepEqual(snapshot(), before)
})
