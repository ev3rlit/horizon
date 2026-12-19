import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compileNetwork, replica } from '../../../src/engine/network/index.js'
import { orders } from '../../../tests/network-order.js'
import { createRegistry, execute, unwrap, type Environment } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const dialect = { $schema: 'https://json-schema.org/draft/2020-12/schema' }
const store = orders()
const data = JSON.stringify(store)
const peer = ['--peer', 'Ada']
const get = ['get', 'actions']
const describe = ['describe', 'action', 'buy']
const schema = ['--emit', 'schema']
const read = ['--stdin']
function available(name = 'Ada') {
  const host = compileNetwork(store).server('catalog')
  try {
    const customer = replica(name)
    const packet = unwrap(host.join(name))
    unwrap(customer.accept(packet))
    return { packet, actions: customer.actions() }
  } finally {
    host.dispose()
  }
}

test('describe a public action from one linked network, detached packet or saved room with no host-only defaults', async (t) => {
  const { dir, call } = await project(t)
  const { packet, actions } = available()
  const network = 'store.json'
  await writeFile(join(dir, network), data)
  const address = ['-f', network, ...peer]
  const saved = ['--room', 'grocery', ...peer]
  const local = call(['create', 'room', 'grocery', '-f', network]).value
  const path = join(dir, '.everlight.room.grocery.json')
  const bytes = await readFile(path, 'utf8')
  const answer = actions.find((a) => a.id === 'buy')!
  for (const [args, input] of [
    [address, undefined],
    [saved, undefined],
    [read, JSON.stringify(packet)],
  ] as const) {
    assert.deepEqual(call([...get, ...args], 0, input).value, actions)
    const description = call([...describe, ...args], 0, input).value
    assert.deepEqual(description, answer)
    assert.doesNotMatch(
      JSON.stringify(description),
      /unitCost|orderSigned|market.funds|balance|default|rejection/,
    )
    const shape = call([...describe, ...args, ...schema], 0, input).value
    assert.deepEqual(shape.required, ['quantity', 'freight'])
    assert.equal(shape.additionalProperties, false)
    assert.deepEqual(shape.properties.quantity, { type: 'integer', minimum: 1, maximum: 4 })
    assert.deepEqual(shape.properties.freight, { type: 'number', minimum: 0, maximum: 8 })
    assert.doesNotMatch(JSON.stringify(shape), /unitCost|orderSigned/)
  }
  assert.deepEqual(call([...get, '--room', 'grocery', '--peer', 'Bo']).value, available('Bo').actions)
  assert.equal(call([...describe, '--room', 'grocery', '--peer', 'Bo'], 1).error.code, 'domain.command')
  assert.equal(call(['inspect', 'room', 'grocery']).value.revision, local.revision)
  assert.equal(await readFile(path, 'utf8'), bytes)
})

test('peer snapshots pass through both CLI projections, fixed commands reject any override and host action shapes stay compatible', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, 'shop.json'), data)
  call(['create', 'room', 'grocer', '-f', 'shop.json'])
  for (const input of [
    ['network', '-f', 'shop.json'],
    ['room', 'grocer'],
  ]) {
    const projected = processRun(['inspect', ...input, ...flags, ...peer, '--pass-through'])
    assert.equal(projected.status, 0, projected.stderr)
    const packet = JSON.parse(projected.stdout)
    assert.equal(packet.kind, 'snapshot')
    const user = processRun(
      [...describe, ...read, ...peer, ...schema, '--pass-through'],
      projected.stdout,
    )
    assert.equal(user.status, 0, user.stderr)
    assert.deepEqual(JSON.parse(user.stdout).required, ['quantity', 'freight'])
    assert.deepEqual(
      cli(['describe', 'action', 'orderOne', ...read, ...schema], 0, projected.stdout).value,
      { ...dialect, not: {} },
    )
  }
  const crate = ['-f', 'packages/cli/examples/crate.domain.yaml']
  assert.deepEqual(cli(['describe', 'action', 'pack', ...crate, ...schema]).value, {
    ...dialect,
    type: 'integer',
    minimum: 1,
    maximum: 3,
  })
  assert.deepEqual(cli(['describe', 'action', 'balance', ...crate, ...schema]).value, {
    ...dialect,
    type: 'number',
    minimum: -0.5,
    maximum: 0.5,
  })
  const shop = ['-f', 'packages/cli/examples/shop.domain.yaml']
  assert.equal(cli([...describe, ...shop]).value.value.unitCost, 7)
  assert.equal(cli([...describe, ...shop, ...schema]).value.properties.quantity.maximum, 4)
  assert.equal(cli([...describe, ...shop, ...peer], 1).error.code, 'input.conflict')
})

test('a wrong recipient or a malformed grant fails through the public replica, no implicit fallback to server commands', () => {
  const { packet, actions } = available()
  const input = JSON.stringify(packet)
  assert.equal(cli([...get, ...read, '--peer', 'Bo'], 1, input).error.code, 'network.recipient')
  assert.equal(cli([...get, ...read], 1, data).error.code, 'input.required')
  assert.equal(cli([...get, '--room', 'missing'], 1).error.code, 'input.required')
  assert.equal(cli([...get, '--room', 'missing', ...peer, ...read], 1, '{').error.code, 'input.conflict')
  assert.equal(
    cli([...get, '--room', 'missing', ...peer, '--session', 'other'], 1).error.code,
    'context.session',
  )
  const duplicate = { ...packet, actions: [...actions, ...actions] }
  assert.equal(cli([...get, ...read], 1, JSON.stringify(duplicate)).error.code, 'network.action')
  const bad = {
    ...packet,
    actions: [
      {
        id: 'buy',
        input: {
          kind: 'record',
          fields: [{ kind: 'field', id: 'quantity', input: { kind: 'integer', min: 3, max: 1 } }],
        },
      },
    ],
  }
  assert.equal(cli([...get, ...read], 1, JSON.stringify(bad)).error.code, 'network.action')
})

test('completion only lists this peer’s commands, respects host grants and reads its explicit source once', async (t) => {
  const { dir, flags, call } = await project(t)
  await writeFile(join(dir, 'orders.json'), data)
  call(['create', 'room', 'food', '-f', 'orders.json'])
  const complete = (...tokens: string[]) =>
    JSON.parse(processRun(['complete', ...flags, '--json', '--', ...tokens]).stdout).value
  assert.deepEqual(complete('run', 'room', 'food', ...peer, '--action', ''), ['buy', 'orderOne'])
  assert.deepEqual(complete('run', 'room', 'food', '--peer', 'Bo', '--action', ''), ['approach'])
  assert.deepEqual(complete('run', 'room', 'food', '--action', ''), [])
  assert.deepEqual(complete('describe', 'action', '--room', 'food', ...peer, 'b'), ['buy'])
  assert.deepEqual(complete('describe', 'action', '--room', 'foo'), ['food'])
  assert.deepEqual(complete('describe', 'action', '-f', 'orders.json', '--peer', 'Bo', 'a'), [
    'approach',
  ])
  const registry = createRegistry()
  const reads: string[] = []
  const env: Environment = {
    project: '.',
    permissions: ['filesystem', 'read', 'execute'],
    read: async (path) => {
      reads.push(path)
      return data
    },
  }
  const words = ['complete', '--', 'describe', 'action', '-f', 'orders.json', ...peer, 'b']
  const cmd = parseArgv(words, registry, 'tabs').command
  const denied = await execute(cmd, { ...env, permissions: ['read', 'filesystem'] }, registry)
  assert.ok(denied.ok)
  assert.deepEqual(denied.value, [])
  assert.deepEqual(reads, [])
  const found = await execute(cmd, env, registry)
  assert.ok(found.ok)
  assert.deepEqual(found.value, ['buy'])
  assert.deepEqual(reads, ['orders.json'])
})
