import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import test from 'node:test'
import { runCli } from '../src/cli.js'
import {
  createInterfaceRegistry,
  createRegistry,
  operationSchema,
  type Environment,
  type InterfaceExchange,
  type InterfaceRequest,
} from '../src/index.js'
import { root } from './process.js'

const environment = (): Environment => ({
  project: '.',
  permissions: ['read', 'control'],
  read: async () => assert.fail('player operations cannot read files'),
})

const order = 'inspect interface market --ref R7'
const settle = 'resolve interface market --ref R7'
const command = 'run interface player --action move --input-id in-key --value 3 --basis B0'
const original = { id: 'market', ref: 'R7', recordRevision: 3, status: 'applied' }
const ok = (value: unknown) => ({ ok: true, value })

function player(exchange: InterfaceExchange) {
  const registry = createInterfaceRegistry(exchange)
  return async (args: string, code = 0) => {
    const out = await runCli([...args.split(' '), '--json'], registry, 'call', environment)
    assert.equal(out.stderr, '')
    assert.equal(out.code, code, out.stdout)
    const reply = JSON.parse(out.stdout)
    assert.equal(reply.ok, code === 0)
    assert.equal(reply.protocolVersion, '1')
    return reply
  }
}

test('Interface discovery exposes four operations and no execution without an owner', async () => {
  const registry = createRegistry()
  assert.deepEqual(
    registry.resource('interfaces').operations.map(({ verb }) => verb),
    ['get', 'inspect', 'run', 'resolve'],
  )
  const schema = operationSchema(registry, 'run', 'interface')
  assert.ok(schema.properties)
  const invoke = player(() => assert.fail('help used the host channel'))
  const { value } = await invoke('--help')
  assert.equal(value.commands.length, 4)
  assert.ok(value.commands.every(({ kind }: { kind: string }) => kind === 'interface'))
  assert.doesNotMatch(JSON.stringify(value), /--workspace|--project|--emit-command|--peer/)
  assert.match(value.commands[0].summary, /inspect interface/)
  assert.match(value.commands[1].summary, /--ref/)
  const input = value.commands[2].options.find(({ flag }: { flag: string }) => flag === '--input-id')
  assert.ok(input.required)
  assert.match(input.description, /in-/)
  const standalone = await runCli(['get', 'interfaces', '--json'], registry, 'no-host', environment)
  assert.equal(standalone.code, 1)
  assert.equal(JSON.parse(standalone.stdout).error.code, 'interface.unavailable')
})

test('The channel gets only the selected operation, read-only limit and explicit arguments', async () => {
  const calls: InterfaceRequest[] = []
  const invoke = player((request) => {
    calls.push(request)
    if (request.op === 'list') return ok([])
    if (request.op === 'run') return ok({ status: 'rejected', code: 'supply.insufficient' })
    return ok(original)
  })
  await invoke('get interfaces --read-only')
  await invoke('inspect interface market')
  await invoke('inspect interfaces market --events')
  assert.equal((await invoke(order + ' --request-id another --read-only')).requestId, 'another')
  assert.deepEqual((await invoke(command)).value, { status: 'rejected', code: 'supply.insufficient' })
  assert.deepEqual((await invoke(settle)).value, original)
  assert.deepEqual(calls, [
    { op: 'list', readOnly: true },
    { op: 'read', id: 'market', readOnly: false },
    { op: 'read', id: 'market', events: true, readOnly: false },
    { op: 'read', id: 'market', ref: 'R7', readOnly: true },
    {
      op: 'run',
      id: 'player',
      action: 'move',
      inputId: 'in-key',
      basis: 'B0',
      value: 3,
      readOnly: false,
    },
    { op: 'resolve', id: 'market', ref: 'R7', readOnly: false },
  ])
})

test('Read-only writes, conflicting inputs, actor selection and authoring never reach the owner', async () => {
  let calls = 0
  const invoke = player(() => {
    calls++
    return ok(original)
  })
  for (const arg of [command, settle])
    assert.equal((await invoke(arg + ' --read-only', 1)).error.code, 'permission.denied')
  for (const id of ['R7', 'in-'])
    assert.equal((await invoke(command.replace('in-key', id), 1)).error.code, 'interface.argument')
  for (const arg of [
    order + ' --events',
    order + ' --peer hidden',
    order + ' --session hidden',
    order + ' --emit-command',
    command.replace('--value 3', ''),
    command.replace('--value 3', '--value 1.5'),
    command + ' --value 1',
    'get outbox --workspace',
    'inspect network --file hidden',
    '--request hidden',
  ]) {
    const reply = await invoke(arg, 1)
    assert.doesNotMatch(JSON.stringify(reply), /hidden|locations|observed/)
  }
  assert.equal(calls, 0)
})

test('Failures cannot forward owner diagnostics, nested causes, history or observation values', async () => {
  for (const code of ['interface.denied', 'interface.stale', 'interface.conflict', 'internal.price']) {
    const invoke = player(() => ({
      ok: false,
      error: { code, message: 'secret', context: { cash: 12 }, cause: { code: 'internal.price' } },
      observed: { cash: 12 },
      locations: [{ file: 'secret' }],
    }))
    const reply = await invoke(order, 1)
    const hidden = code === 'internal.price'
    assert.deepEqual(reply.error, {
      code: hidden ? 'interface.unavailable' : code,
      kind: hidden ? 'failure' : 'rejection',
      phase: 'runtime',
      path: [],
      context: {},
    })
    assert.doesNotMatch(JSON.stringify(reply), /secret|cash|locations|observed|price/)
  }
  const invoke = player(() => {
    throw Error('secret')
  })
  assert.equal((await invoke(order, 1)).error.code, 'interface.unavailable')
})

test('Forked CLI is confined to one owner exchange and exits after reply or disconnect', async () => {
  for (const mode of ['success', 'disconnect', 'authoring', 'timeout']) {
    const args =
      mode === 'authoring'
        ? 'get outbox --workspace'
        : order + (mode === 'timeout' ? ' --timeout 50' : '')
    const child = fork(root + 'packages/cli/src/main.ts', [...args.split(' '), '--json'], {
      cwd: root,
      silent: true,
      execArgv: ['--import', 'tsx'],
      timeout: 15000,
    })
    let stdout = '',
      stderr = ''
    child.stdout!.on('data', (part) => {
      stdout += part
    })
    child.stderr!.on('data', (part) => {
      stderr += part
    })
    const sent: unknown[] = []
    child.on('message', (request) => {
      sent.push(request)
      if (mode === 'success') child.send(ok(original))
      if (mode === 'disconnect') child.disconnect()
    })
    // Node can omit the aggregate close event when the parent disconnects IPC.
    const [[exit, signal]] = await Promise.all([
      once(child, 'exit'),
      finished(child.stdout!),
      finished(child.stderr!),
    ])
    assert.equal(signal, null)
    assert.equal(stderr, '')
    assert.equal(exit, mode === 'success' ? 0 : 1, stdout)
    const reply = JSON.parse(stdout)
    assert.deepEqual(
      sent,
      mode === 'authoring' ? [] : [{ op: 'read', id: 'market', ref: 'R7', readOnly: false }],
    )
    if (mode === 'success') assert.deepEqual(reply.value, original)
    else
      assert.equal(reply.error.code, mode === 'authoring' ? 'resource.unknown' : 'interface.unavailable')
  }
})
