import assert from 'node:assert/strict'
import { openExample } from './live.js'
import { mountInterfaceHud } from './hud.js'
import { attachTools } from './transport.js'

// The trusted owner holds the original approval. Neither child opens another shop.
const game = openExample({ loseReply: true, failDelivery: true })
const player = game.connect('Ada', false)
const hud = mountInterfaceHud(player)
const reader = attachTools(player)
const helper = attachTools(game.connect('helper', true))
try {
  game.delegate()
  const {
    view,
    requests: [ref],
  } = hud.read('counter')
  const before = hud.receipt(ref)
  const cli = await reader.cli(['get', 'interface-request', ref])
  assert.equal(cli.code, 0)
  assert.deepEqual(cli.json.value, before)
  const confirmation = await helper.call('everlight.confirm_interface_request', { ref })
  assert.deepEqual(confirmation.result?.structuredContent, {
    ok: true,
    value: { ref, status: 'applied' },
  })
  const reply = await reader.call('everlight.get_interface_request', { ref })
  const after = hud.receipt(ref)
  assert.deepEqual(reply.result?.structuredContent, { ok: true, value: after })
  assert.strictEqual(hud.read('counter').view, view)
  assert.deepEqual(game.shop.counter.outputs, [2])
  console.log(JSON.stringify({ view, before, after }, null, 2))
} finally {
  hud.close()
  await Promise.all([reader.close(), helper.close()])
  game.close()
}
