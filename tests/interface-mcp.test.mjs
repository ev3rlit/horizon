import assert from 'node:assert/strict'
import { fork, spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import expected from '../docs/features/interface-intent/p2-expected.json' with { type: 'json' }

const script = 'scripts/runtime-mcp.mjs'
const run = { id: 'scout-a1', action: 'potion', basis: 'S0', inputId: 'in-H1', value: 1 }
const order = { id: 'shop-a4', ref: 'R1' }
const ok = (value) => ({ ok: true, value })

// Send pipelined stdio calls so an IPC answer cannot satisfy the next request.
// Only the parent can answer the dedicated channel.
async function serve(t, flags, calls, owner, env = process.env) {
  const child = owner
    ? fork(script, flags, { silent: true, execArgv: [], env })
    : spawn(process.execPath, [script, ...flags])
  t.after(() => {
    if (child.exitCode === null) child.kill()
  })
  // Explicit parent-side IPC disconnection can outlive the child's exit event.
  const closed = Promise.all([once(child, 'exit'), once(child.stdout, 'end'), once(child.stderr, 'end')])
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (value) => (stdout += value))
  child.stderr.setEncoding('utf8').on('data', (value) => (stderr += value))
  const requests = []
  child.on('message', (request) => {
    requests.push(request)
    const reply = owner(request, requests.length)
    if (reply) child.send(reply)
    else child.disconnect()
  })
  const messages = [
    {
      id: 'init',
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'public', version: '1' },
      },
    },
    { method: 'notifications/initialized' },
    { id: 'tools', method: 'tools/list' },
    ...calls.map(([tool, args], id) => ({
      id,
      method: 'tools/call',
      params: { name: 'everlight.' + tool, arguments: args },
    })),
  ]
  child.stdin.end(messages.map((m) => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n').join(''))
  const [exit] = await closed
  assert.deepEqual(exit, [0, null], stderr)
  assert.equal(stderr, '')
  const [init, list, ...responses] = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(init.result.protocolVersion, '2025-11-25')
  assert.equal(list.id, 'tools')
  assert.equal(responses.length, calls.length)
  const results = responses.map(({ id, error, result }, index) => {
    assert.equal(id, index)
    if (error) {
      assert.deepEqual(error, { code: -32602, message: 'Unknown tool' })
      return error.code
    }
    const body = result.structuredContent
    assert.equal(result.isError, !body.ok)
    assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(body) }])
    return body
  })
  return { tools: list.result.tools, requests, results }
}

test('P2-A/D · public discovery and four distinct operations preserve the host result', async (t) => {
  const input = [
    ['interface_list'],
    ['interface_read', { id: run.id }],
    ['interface_run', run],
    ['interface_read', order],
    ['interface_resolve', order],
    ['interface_run', { ...run, id: order.id, basis: 'B0', inputId: 'in-B1', action: 'buy' }],
    ['run', { project: {} }],
    ['observe'],
  ]
  const answers = [
    ok(expected.catalog.ada),
    ok(expected.views.scout799),
    ok(expected.results.direct),
    ok(expected.results.pending),
    expected.denied,
    ok(expected.results.insufficient),
  ]
  const { tools, results, requests } = await serve(t, ['--interface'], input, (_, i) => answers[i - 1])
  assert.deepEqual(
    tools.map((t) => t.name),
    ['list', 'read', 'run', 'resolve'].map((op) => 'everlight.interface_' + op),
  )
  assert.deepEqual(
    tools.map((t) => t.annotations.readOnlyHint),
    [true, true, false, false],
  )
  assert.ok(tools.every((t) => t.inputSchema.additionalProperties === false))
  assert.deepEqual(tools[1].inputSchema.not, { required: ['ref', 'events'] })
  assert.doesNotMatch(JSON.stringify(tools), /potion|buy|R1|Ada|cash|default/i)
  assert.deepEqual(
    requests,
    input
      .slice(0, 6)
      .map(([tool, args]) => ({ op: tool.slice('interface_'.length), ...args, readOnly: false })),
  )
  assert.deepEqual(results, [...answers, -32602, -32602])
})

test('P2-B · read-only never forwards writes, impersonation or ambiguous selectors', async (t) => {
  const input = [
    ['interface_list'],
    ['interface_read', order],
    ['interface_read', { id: run.id, events: true }],
    ['interface_run', run],
    ['interface_resolve', order],
    ['interface_read', { ...order, events: true }],
    ['interface_read', { ...order, peer: 'Ada' }],
    ['interface_list', { readOnly: false }],
    ['interface_list', null],
  ]
  const answers = [[], expected.results.pending, expected.events].map(ok)
  const { tools, requests, results } = await serve(
    t,
    ['--interface', '--read-only'],
    input,
    (_, i) => answers[i - 1],
  )
  assert.deepEqual(
    tools.map((t) => t.name),
    ['everlight.interface_list', 'everlight.interface_read'],
  )
  assert.ok(tools.every((t) => t.annotations.readOnlyHint))
  assert.deepEqual(requests, [
    { op: 'list', readOnly: true },
    { op: 'read', ...order, readOnly: true },
    { op: 'read', id: run.id, events: true, readOnly: true },
  ])
  assert.deepEqual(results.slice(0, 5), [...answers, -32602, -32602])
  for (const result of results.slice(5)) assert.equal(result.error.code, 'interface.argument')
})

test('P2-B · bad input stays local and late diagnostics cannot appear in either result channel', async (t) => {
  const calls = [
    ['interface_run', { ...run, inputId: 'R1' }],
    ['interface_run', { ...run, inputId: 'in-' }],
    ['interface_run', { ...run, value: 1.5 }],
    ['interface_run', { ...run, value: undefined }],
    ['interface_run', { ...run, subject: 'Ada' }],
    ...Array.from({ length: 3 }, () => ['interface_read', order]),
  ]
  const { requests, results } = await serve(t, ['--interface'], calls, (_, i) => ({
    ok: false,
    observed: { cash: 12 },
    error: {
      code: ['interface.denied', 'interface.stale', 'internal.inventory'][i - 1],
      message: 'private',
      cause: { cash: 12 },
      context: { amount: 12 },
    },
  }))
  assert.equal(requests.length, 3)
  for (const result of results.slice(0, 5)) assert.equal(result.error.code, 'interface.argument')
  assert.deepEqual(results[5], expected.denied)
  assert.equal(results[6].error.code, 'interface.stale')
  assert.equal(results[7].error.code, 'interface.unavailable')
  assert.doesNotMatch(
    JSON.stringify(results),
    /internal|inventory|private|cash|amount|observed|cause|Ada/,
  )
})

test('P2-B · unavailable or disconnected owner never starts a replacement session', async (t) => {
  const calls = [['interface_read', order], ['interface_list']]
  for (const owner of [undefined, () => undefined]) {
    const { results, requests } = await serve(t, ['--interface'], calls, owner)
    assert.equal(requests.length, owner ? 1 : 0)
    for (const result of results) assert.equal(result.error.code, 'interface.unavailable')
  }
})

test('A player transport never inherits local authoring or bound tools from the environment', async (t) => {
  const { tools, results, requests } = await serve(
    t,
    ['--interface', '--read-only'],
    [['get_interface'], ['run'], ['interface_list']],
    () => ok([]),
    { ...process.env, EVERLIGHT_INTERFACE_CHANNEL: '1' },
  )
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['everlight.interface_list', 'everlight.interface_read'],
  )
  assert.deepEqual(results, [-32602, -32602, ok([])])
  assert.deepEqual(requests, [{ op: 'list', readOnly: true }])
})
