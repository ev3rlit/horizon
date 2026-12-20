import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { component, entity, event, increment, ref, when } from '../../../src/engine/composition/index.js'
import {
  clientInput,
  compileNetwork,
  network,
  replicate,
  serverOnly,
  visibleTo,
} from '../../../src/engine/network/index.js'
import { root } from './process.js'
import { opening } from './model-session.js'
import { pin } from './sessions.js'

const quantity = ref('Ore', 'Stock', 'lot', 'quantity')
const stock = network(
  entity(
    'Ore',
    component('Stock', {
      type: 'struct',
      fields: {
        lot: {
          type: 'struct',
          fields: {
            quantity: { type: 'integer', default: 9 },
            reserve: { type: 'integer', default: 4 },
          },
        },
      },
    }),
    when(event('debit'), increment(quantity, -1)),
  ),
  replicate(quantity, clientInput('Owner', 'debit'), visibleTo('Owner')),
  replicate(ref('Ore', 'Stock', 'lot', 'reserve'), serverOnly()),
)
const key = 'Ore.Stock.lot.quantity'
const reserve = 'Ore.Stock.lot.reserve'
const replay = ['replay', 'network', '--stdin', '--actions', 'actions.json', '--peer']
const authority = ['--peer', 'Owner']
test('a nested health field reaches only its owner through the real server, projection and local replica', async (t) => {
  const { run, dir } = await opening(t)
  const encounter = JSON.parse(
    await readFile(
      root + 'docs/features/entity-modeling-language/examples/character/encounter.game.json',
      'utf8',
    ),
  )
  const current = 'Rowan.Health.current'
  const maximum = 'Rowan.Health.maximum'
  const model = network(
    encounter,
    replicate(ref('Rowan', 'Health', 'current'), serverOnly(), visibleTo('Owner')),
    replicate(ref('Rowan', 'Health', 'maximum'), serverOnly()),
  )
  const inputs = [{ at: 1, event: 'hit', entity: 'Rowan', value: { amount: 20 } }]
  await writeFile(join(dir, 'inputs.json'), JSON.stringify(inputs))
  const opts = ['--stdin', '--replay', 'inputs.json', '--peer']
  const host = compileNetwork(model).server('inspector', { inputs, seed: 0 })
  try {
    assert.ok(host.advanceTo(1).ok)
    for (const peer of ['Owner', 'Viewer']) {
      const packet = await run(['inspect', 'network', ...opts, peer], 0, model)
      const direct = host.join(peer)
      assert.ok(direct.ok)
      assert.deepEqual(packet.value, direct.value)
      const after = await run(['replay', 'network', ...opts, peer], 0, model)
      assert.deepEqual(
        after.value.values,
        peer === 'Owner' ? { [current]: 100, [maximum]: 150 } : { [maximum]: 150 },
      )
      if (peer === 'Viewer')
        assert.doesNotMatch(JSON.stringify([packet, after]), /Health\.current|Damaged|Health\.ratio/)
    }
  } finally {
    host.dispose()
  }
  await writeFile(
    join(dir, 'actions.json'),
    JSON.stringify([
      { kind: 'sample', field: current, at: 1, time: 1 },
      { kind: 'sync', at: 1 },
      { kind: 'sample', field: current, at: 1, time: 1 },
    ]),
  )
  const hidden = await run([...replay, 'Viewer', '--replay', 'inputs.json'], 1, model)
  assert.equal(hidden.error.code, 'network.hidden')
  assert.deepEqual(hidden.observed.values, { [maximum]: 150 })
  const sender = (await run([...replay, 'Owner', '--replay', 'inputs.json'], 0, model)).value
  // Advancing the host does not publish a new frame until the peer syncs.
  assert.equal(sender.steps[0].value, 120)
  assert.equal(sender.steps[2].value, 100)
  await writeFile(
    join(dir, 'actions.json'),
    JSON.stringify([
      { kind: 'sync', at: 1 },
      { kind: 'send', field: current, at: 1, value: 300 },
    ]),
  )
  const denied = await run([...replay, 'Owner', '--replay', 'inputs.json'], 1, model)
  assert.equal(denied.error.code, 'network.authority')
  assert.equal(denied.observed.values[current], 100)
})

test('a predicted client field is reconciled at its full path without overwriting its sibling', async (t) => {
  const { run, dir } = await opening(t)
  compileNetwork(stock)
  await writeFile(
    join(dir, 'actions.json'),
    JSON.stringify([
      { kind: 'send', at: 0, field: key, value: 1, prediction: 7, lostReplies: 1 },
      { kind: 'sync', at: 0 },
      { kind: 'sample', at: 0, field: reserve, time: 0 },
      { kind: 'reconnect', at: 1 },
    ]),
  )
  const result = (await run([...replay, 'Owner'], 0, stock)).value
  assert.equal(result.processed, 1)
  assert.deepEqual(result.values, { [key]: 8, [reserve]: 4 })
  assert.equal(result.steps[0].deliveries, 2)
  assert.deepEqual(result.steps[1].corrections, [{ field: key, predicted: 7, actual: 8 }])
  assert.equal(result.steps[2].value, 4)
  const denied = await run([...replay, 'Viewer'], 1, stock)
  assert.equal(denied.error.code, 'network.authority')
  assert.deepEqual(denied.observed.values, { [reserve]: 4 })
})

test('a persisted room preserves nested field identity, publication guards and peer visibility', async (t) => {
  const { run } = await opening(t)
  const start = (await run(['create', 'room', 'mine', '--stdin'], 0, stock)).value
  const send = ['run', 'room', 'mine', '--field', key, '--value', '1', ...pin(start.revision)]
  assert.equal((await run([...send, '--peer', 'Viewer'], 1)).error.code, 'network.authority')
  const accepted = (await run([...send, ...authority])).value
  assert.equal(accepted.request.field, key)
  assert.equal(accepted.request.sequence, 1)
  assert.equal((await run([...send, ...authority], 1)).error.code, 'revision.conflict')
  const read = async (peer: string) =>
    (await run(['inspect', 'room', 'mine', '--peer', peer])).value.fields
  const values = (rows: { field: string; value: number }[]) =>
    Object.fromEntries(rows.map((item) => [item.field, item.value]))
  assert.deepEqual(values(await read('Owner')), { [key]: 8, [reserve]: 4 })
  assert.deepEqual(values(await read('Viewer')), { [reserve]: 4 })
})
