import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { compileNetwork, replica, projectRoom, roomSchema } from '../../../src/engine/network/index.js'
import { orders } from '../../../tests/network-order.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { pin, project } from './sessions.js'
import { cli } from './process.js'

const order = { quantity: 3, freight: 2.5 }
const peer = ['--peer', 'Ada']
const buy = ['run', 'room', 'grocer', ...peer, '--action', 'buy', '--value']
const confirm = ['confirm', 'room', 'grocer', ...peer]
const setup = ['create', 'room', 'grocer', '--stdin']
const source = JSON.stringify(orders())

test('a public order survives a lost receipt and a reload, without forwarding host-owned fields or shipping twice', async (t) => {
  const { dir, call, flags } = await project(t)
  const archive = () => readFile(join(dir, '.everlight.room.grocer.json'), 'utf8')
  const initial = call(setup, 0, source).value
  const bytes = await archive()
  const request = [...buy, JSON.stringify(order), '--lost-replies', '3', ...pin(initial.revision)]
  const preview = call([...request, '--dry-run', '--read-only'], 1)
  assert.equal(preview.error.code, 'network.unavailable')
  assert.equal(preview.observed.applied, false)
  assert.equal(await archive(), bytes)
  const registry = createRegistry()
  const cmd = parseArgv([...request, ...flags, '--dry-run'], registry, 'receipt').command
  const result = await execute(cmd, localEnvironment(dir), registry)
  assert.deepEqual(result, { ...preview, requestId: 'receipt' })
  const lost = call(request, 1)
  assert.deepEqual(lost.observed, { ...preview.observed, applied: true })
  assert.equal(lost.observed.deliveries, 3)
  assert.equal(lost.observed.room.receipts, 1)
  assert.equal(lost.observed.room.pending, 1)
  assert.deepEqual(lost.observed.request.value, order)
  const committed = await archive()
  const state = roomSchema.parse(JSON.parse(committed))
  const expected = state.history[0].deliveries[0]
  assert.deepEqual(expected.command, lost.observed.request)
  const receipt = call([...confirm, '--sequence', '1']).value
  assert.deepEqual(receipt, expected.receipt)
  assert.equal(receipt.result.ok, true)
  const again = { ...expected.command, value: { freight: 2.5, quantity: 3 } }
  assert.deepEqual(call([...confirm, '--stdin'], 0, stringify(again)).value, receipt)
  const changed = { ...again, value: { ...again.value, quantity: 2 } }
  assert.equal(call([...confirm, '--stdin'], 1, JSON.stringify(changed)).error.code, 'network.conflict')
  assert.equal(call(request, 1).error.code, 'revision.conflict')
  const view = call(['inspect', 'room', 'grocer', ...peer]).value
  assert.deepEqual(view, unwrap(projectRoom(state, 'Ada')))
  const amounts = Object.fromEntries(
    view.fields.map(({ field, value }: { field: string; value: number }) => [field, value]),
  )
  assert.deepEqual(amounts, { 'Shop.balance': 26.5, 'Shop.shipments': 1 })
  assert.deepEqual(
    call(['get', 'outbox', 'grocer']).value.outputs.map(
      (entry: { output: { value: number } }) => entry.output.value,
    ),
    [23.5],
  )
  assert.doesNotMatch(
    JSON.stringify([view, lost.observed, receipt]),
    /unitCost|orderSigned|market.funds|rejections/,
  )
  assert.equal(await archive(), committed)
})

test('live peer contract rejects partial, widened and extra fields before committing, scalar writes stay numeric', async (t) => {
  const { call, dir } = await project(t)
  const initial = call(setup, 0, source).value
  const archive = () => readFile(join(dir, '.everlight.room.grocer.json'), 'utf8')
  const bytes = await archive()
  const patch = pin(initial.revision)
  for (const invalid of [
    { ...order, unitCost: 1 },
    { quantity: 3 },
    { ...order, quantity: 5 },
    { ...order, quantity: 1.5 },
    { ...order, freight: 9 },
    1,
  ]) {
    const refused = call([...buy, JSON.stringify(invalid), ...patch], 1)
    assert.equal(refused.error.code, 'network.argument')
    assert.equal(refused.observed, undefined)
  }
  const scalar = call(
    [
      'run',
      'room',
      'grocer',
      ...peer,
      '--field',
      'Shop.balance',
      '--value',
      JSON.stringify(order),
      ...patch,
    ],
    1,
  )
  assert.deepEqual(scalar.error.path, ['arguments', 'value'])
  assert.equal(
    call(
      [
        'run',
        'room',
        'grocer',
        '--peer',
        'Bo',
        '--action',
        'buy',
        '--value',
        JSON.stringify(order),
        ...patch,
      ],
      1,
    ).error.code,
    'network.authority',
  )
  assert.equal(await archive(), bytes)
  const done = call([...buy, JSON.stringify(order), '--lost-replies', '2', ...patch]).value
  assert.equal(done.deliveries, 3)
  assert.equal(done.request.sequence, 1)
  assert.deepEqual(done.request.value, order)
  const normal = call(['run', 'room', 'grocer', ...peer, '--action', 'buy', ...pin(done.revision)]).value
  assert.equal(normal.request.sequence, 2)
  assert.equal(normal.request.value, undefined)
  assert.deepEqual(
    call(['get', 'outbox', 'grocer']).value.outputs.map(
      (entry: { output: { value: number } }) => entry.output.value,
    ),
    [23.5, 7],
  )
})

test('a scripted peer and a direct replica agree across duplicate record submissions, reconnect and confirmation', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'orders.json'), source)
  const replay = ['replay', 'network', '-f', 'orders.json', ...peer, '--actions', '-']
  const action = { kind: 'act', at: 0, id: 'buy', value: order, repeat: 2 }
  const script = [action, { kind: 'reconnect', at: '0s' }, { kind: 'confirm', at: 0, sequence: 1 }]
  const response = call(replay, 0, stringify(script)).value
  const host = compileNetwork(orders()).server('Market')
  try {
    const client = replica('Ada')
    unwrap(client.accept(unwrap(host.join('Ada'))))
    const command = unwrap(client.act('buy', order))
    const first = unwrap(host.receive('Ada', command))
    assert.deepEqual(unwrap(host.receive('Ada', command)), first)
    const next = unwrap(host.join('Ada'))
    assert.equal(next.kind, 'snapshot')
    assert.deepEqual(response.actions, next.actions)
    assert.deepEqual(
      response.values,
      Object.fromEntries(next.fields.map(({ field, value }) => [field, value])),
    )
    assert.equal(response.processed, 1)
    assert.deepEqual(response.steps[0].value, order)
    assert.equal(response.steps[0].deliveries, 2)
    assert.equal(response.steps.at(-1).sequence, 1)
  } finally {
    host.dispose()
  }
  const rejected = call(
    replay,
    1,
    stringify([...script, { ...action, value: { ...order, unitCost: 1 } }]),
  )
  assert.equal(rejected.error.code, 'network.argument')
  assert.deepEqual(rejected.locations[0].source, [3, 'value'])
  assert.deepEqual(rejected.observed.values, response.values)
})

test('the shop example reads updated sales after its increment and publishes the same total once', async (t) => {
  const dir = 'packages/cli/examples/shop.'
  const shop = dir + 'domain.yaml'
  const result = cli(['simulate', 'domain', 'buy', '-f', shop, '--value', JSON.stringify(order)]).value
  assert.equal(result.state.values['Shop.sales'], 23.5)
  assert.deepEqual(
    result.outputs.map((o: { name: string; value: number }) => [o.name, o.value]),
    [['salesChanged', 23.5]],
  )
  const network = cli([
    'compose',
    'network',
    '-f',
    shop,
    '--with',
    dir + 'fields.yaml',
    '--grants',
    dir + 'grants.yaml',
  ]).value
  const { call } = await project(t)
  const made = call(setup, 0, JSON.stringify(network)).value
  call([...buy, JSON.stringify(order), '--lost-replies', '1', ...pin(made.revision)])
  const out = call(['get', 'outbox', 'grocer']).value.outputs
  assert.deepEqual(
    out.map((o: { output: object }) => o.output),
    result.outputs,
  )
  const view = call(['inspect', 'room', 'grocer', ...peer]).value
  assert.equal(view.fields[0].value, 23.5)
  assert.doesNotMatch(JSON.stringify(view), /unitCost|orderSigned/)
  assert.equal(network.commands[0].value.unitCost, 7)
})
