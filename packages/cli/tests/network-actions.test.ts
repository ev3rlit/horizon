import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  compileNetwork,
  grant,
  network,
  networkSchema,
  replica,
} from '../../../src/engine/network/index.js'
import { counter, trading } from '../../../tests/network-counter.js'
import { parseArgv } from '../src/cli.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { project } from './sessions.js'
import { cli, root, processRun } from './process.js'

const prefix = 'packages/cli/examples/counter.'
const assemble = [
  'compose',
  'network',
  '-f',
  prefix + 'domain.yaml',
  '--with',
  prefix + 'fields.yaml',
  '--contract',
  prefix + 'contract.yaml',
]
const grants = prefix + 'grants.yaml'
const setup = [...assemble, '--grants', grants]
const original = counter()
const channel = (peer: string, command = 'replay') => [command, 'network', '--peer', peer, '--stdin']
const messages = (...actions: unknown[]) => JSON.stringify(actions)
const order = { at: 0, kind: 'act', id: 'buy', value: 3 }
const sync = { at: 0, kind: 'sync' }
const host = JSON.stringify(original)

test('a composed host makes only explicitly granted commands and public fields visible to each replica', async () => {
  const without = cli(assemble).value
  assert.equal(without.grants, undefined)
  assert.equal(cli(channel('Ada', 'inspect'), 0, JSON.stringify(without)).value.actions, undefined)
  const actual = cli(setup).value
  assert.deepEqual(actual, original)
  assert.deepEqual(
    cli(['get', 'schema', 'network-grants']).value,
    networkSchema.shape.grants.unwrap().toJSONSchema({ io: 'input' }),
  )
  const composed = cli(
    ['compose', 'network', '--stdin', '--grants', grants],
    0,
    JSON.stringify(without),
  ).value
  assert.deepEqual(composed, original)
  for (const peer of ['Ada', 'Bo']) {
    const instance = compileNetwork(original).server('inspector')
    try {
      const expected = instance.join(peer)
      assert.ok(expected.ok && expected.value.kind === 'snapshot')
      const view = cli(channel(peer, 'inspect'), 0, host).value
      assert.deepEqual(view, expected.value)
      assert.doesNotMatch(
        JSON.stringify(view),
        /unitPrice|purchaseItem|remove|supplied|supply.insufficient|internal.inventory/,
      )
      if (peer === 'Bo') assert.doesNotMatch(JSON.stringify(view), /buy|cash|items|actions|Ada/)
      else assert.deepEqual(view.actions, [{ id: 'buy', input: { kind: 'integer', min: 1, max: 3 } }])
    } finally {
      instance.dispose()
    }
  }
  const record = parse(await readFile(root + prefix + 'domain.yaml', 'utf8'))
  assert.deepEqual(record, trading)
})

test('a lost reply, repeated delivery and reconnect debit exactly once with an unchanged request', async () => {
  const args = [...channel('Ada'), '--actions', prefix + 'orders.yaml', '--request-id', 'orders']
  const pass = processRun([...setup, '--pass-through'])
  assert.equal(pass.status, 0, pass.stderr)
  const response = cli(args, 0, pass.stdout)
  const { values, actions, processed, steps } = response.value
  assert.deepEqual(values, { 'Counter.cash': 8, 'Counter.stock': 5, 'Counter.items': 3 })
  assert.equal(processed, 1)
  assert.equal(response.value.epoch, 2)
  assert.deepEqual(steps[0], { kind: 'act', sequence: 1, id: 'buy', value: 3, deliveries: 4 })
  assert.doesNotMatch(
    JSON.stringify(response),
    /unitPrice|purchaseItem|remove|supplied|supply.insufficient|internal.inventory/,
  )
  let emitted = 0
  const server = compileNetwork(original).server('orders', {
    onEmit: () => {
      emitted++
    },
  })
  try {
    const client = replica('Ada')
    const joined = server.join('Ada')
    assert.ok(joined.ok && client.accept(joined.value).ok)
    assert.deepEqual(actions, client.actions())
    const message = client.act('buy', 3)
    assert.ok(message.ok)
    assert.deepEqual(cli(['validate', 'protocol', '--stdin'], 0, JSON.stringify(message.value)).value, {
      valid: true,
      kind: 'act',
    })
    for (let i = 0; i < 4; i++) assert.ok(server.receive('Ada', message.value).ok)
    assert.equal(emitted, 1)
    const packet = server.join('Ada')
    assert.ok(packet.ok)
    assert.deepEqual(
      values,
      Object.fromEntries(packet.value.fields.map((row) => [row.field, row.value])),
    )
  } finally {
    server.dispose()
  }
  const registry = createRegistry()
  const result = await execute(
    parseArgv(args, registry, 'orders', root).command,
    localEnvironment(root, { stdin: async () => host }),
    registry,
  )
  assert.deepEqual(result, response)
})

test('an unauthorized peer and invalid arguments are refused before the server sees a write', async (t) => {
  const { call, dir } = await project(t)
  const args = (peer: string) => [...channel(peer), '--actions', 'orders.json']
  for (const [peer, input, code, key] of [
    ['Bo', order, 'network.authority', 'id'],
    ['Ada', { ...order, id: 'remove' }, 'network.authority', 'id'],
    ['Ada', { ...order, value: 1.25 }, 'network.argument', 'value'],
    ['Ada', { ...order, value: 4 }, 'network.argument', 'value'],
    ['Ada', { ...order, value: 0 }, 'network.argument', 'value'],
  ] as const) {
    await writeFile(join(dir, 'orders.json'), messages(input))
    const result = call(args(peer), 1, host)
    assert.equal(result.error.code, code)
    assert.equal(result.locations[0].file, 'orders.json')
    assert.deepEqual(result.locations[0].source, [0, key])
    assert.equal(result.observed.processed, 0)
    assert.deepEqual(result.observed.steps, [])
    if (peer === 'Bo') assert.doesNotMatch(JSON.stringify(result.observed), /cash|items|buy|actions|Ada/)
  }
  await writeFile(
    join(dir, 'orders.json'),
    messages(order, sync, { ...order, value: 2 }, sync, { at: '1s', kind: 'act', id: 'buy' }),
  )
  const shown = call(args('Ada'), 1, host)
  assert.equal(shown.error.code, 'supply.insufficient')
  assert.equal(shown.error.context.committed, false)
  assert.equal(shown.observed.values['Counter.items'], 5)
  assert.equal(shown.observed.values['Counter.cash'], 0)
  const privateHost = network(trading, original.fields, grant('Ada', 'buy'))
  const hidden = call(args('Ada'), 1, JSON.stringify(privateHost))
  assert.equal(hidden.error.code, 'network.actionRejected')
  assert.doesNotMatch(
    JSON.stringify(hidden),
    /unitPrice|internal.inventory|purchaseItem|supply.insufficient/,
  )
  await writeFile(join(dir, 'orders.json'), messages({ ...order, lostReplies: 3 }))
  const timeout = call(args('Ada'), 1, host)
  assert.equal(timeout.error.code, 'network.unavailable')
  assert.deepEqual(timeout.observed.unconfirmed, { kind: 'act', sequence: 1, deliveries: 3 })
  assert.equal(timeout.observed.values['Counter.cash'], 20)
})

test('an explicit confirmation reconnects after three lost replies and retrieves the original outcome without resending', async (t) => {
  const { dir, call } = await project(t)
  const args = [...channel('Ada'), '--actions', 'request.json']
  const action = { ...order, at: '100ms', lostReplies: 3, onUnavailable: 'confirm' }
  const revisit = { kind: 'confirm', at: '250ms', sequence: 1 }
  const replay = async (status: number, ...entries: unknown[]) => {
    await writeFile(join(dir, 'request.json'), messages(...entries))
    return call(args, status, host)
  }
  const { value } = await replay(0, action, revisit)
  assert.equal(value.processed, 1)
  assert.equal(value.epoch, 2)
  assert.equal(value.values['Counter.cash'], 8)
  assert.equal(value.values['Counter.items'], 3)
  assert.equal(value.steps[0].deliveries, 3)
  assert.deepEqual(value.steps[0].confirmation, { epoch: 1, tick: 100000 })
  assert.deepEqual(value.steps[1], { kind: 'confirm', sequence: 1, epoch: 1, tick: 100000 })
  const refused = await replay(1, order, action)
  assert.equal(refused.error.code, 'supply.insufficient')
  assert.equal(refused.error.context.committed, false)
  assert.equal(refused.observed.unconfirmed, undefined)
  assert.deepEqual(refused.observed.confirmation, { epoch: 1, sequence: 2, tick: 100000 })
  assert.equal(refused.observed.values['Counter.cash'], 8)
  assert.equal(refused.observed.processed, 2)
  const unseen = await replay(1, revisit)
  assert.equal(unseen.error.code, 'actions.request')
  assert.deepEqual(unseen.locations[0].source, [0, 'sequence'])
  const still = await replay(1, { ...action, onUnavailable: 'resend' })
  assert.equal(still.error.code, 'schema.invalid')
})

test('field and action receipts have a bounded history and never advance the sequence on lookup', async (t) => {
  const { call, dir } = await project(t)
  const lift = await readFile(root + 'packages/cli/examples/lift.network.yaml', 'utf8')
  const args = [...channel('Ada'), '--actions', 'switches.json']
  const list: unknown[] = []
  for (let i = 0; i < 65; i++) {
    list.push(
      {
        kind: 'send',
        at: 0,
        field: 'Lift.count',
        value: 1,
        ...(i === 0 && { onUnavailable: 'confirm', lostReplies: 3 }),
      },
      sync,
    )
  }
  list.push({ kind: 'confirm', at: '10ms', sequence: 2 }, { kind: 'confirm', at: '11ms', sequence: 65 })
  await writeFile(join(dir, 'switches.json'), JSON.stringify(list))
  const result = call(args, 0, lift).value
  assert.equal(result.processed, 65)
  assert.equal(result.values['Lift.count'], 65)
  assert.deepEqual(result.steps[0].confirmation, { epoch: 1, tick: 0 })
  assert.equal(result.steps.at(-1).sequence, 65)
  list.push({ kind: 'confirm', at: '12ms', sequence: 1 })
  await writeFile(join(dir, 'switches.json'), JSON.stringify(list))
  const expired = call(args, 1, lift)
  assert.equal(expired.error.code, 'network.expired')
  assert.equal(expired.observed.values['Lift.count'], 65)
  assert.deepEqual(expired.locations[0].source, [132, 'sequence'])
})

test('grant diagnostics retain the host index and map to the appended document', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'network.json'), host)
  const args = ['compose', 'network', '-f', 'network.json', '--grants', '-']
  for (const [item, code, key] of [
    [grant('Bo', 'absent'), 'network.action', ['action']],
    [grant('Ada', 'buy'), 'network.duplicateGrant', ['action']],
    [grant('Bo', 'buy', 'stock.low', 'stock.low'), 'network.duplicateRejection', ['rejections', 1]],
  ] as const) {
    const failed = call(args, 1, JSON.stringify([item]))
    assert.equal(failed.error.code, code)
    assert.deepEqual(failed.error.path, ['grants', 1, ...key])
    assert.equal(failed.locations[0].file, '-')
    assert.deepEqual(failed.locations[0].source, [0, ...key])
  }
  assert.equal(await readFile(join(dir, 'network.json'), 'utf8'), host)
  assert.equal(
    call(['compose', 'network', '--stdin', '--grants', '-'], 1, host).error.code,
    'input.conflict',
  )
})
