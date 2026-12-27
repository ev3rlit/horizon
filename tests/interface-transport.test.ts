import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { InterfaceCall } from 'everlight-engine/interface'
import { openExample } from '../examples/interface-intent/live.js'
import { openTools } from '../examples/interface-intent/transport.js'

const run = [
  'run',
  'interface',
  'scout',
  '--action',
  'potion',
  '--value',
  '1',
  '--input-id',
  'in-1',
  '--basis',
  'b1',
]
const use = { id: 'scout', action: 'potion', value: 1, inputId: 'in-1', basis: 'b1' }
const reads = [
  'everlight.get_interface',
  'everlight.get_interface_request',
  'everlight.get_interface_event',
]
const controls = ['everlight.run_interface', 'everlight.confirm_interface_request']

test('P2-B · count real declaration sessions in bound MCP children, including a writable positive control', async (t) => {
  const project = JSON.parse(readFileSync('examples/multi-world-runtime/room.runtime.json', 'utf8'))
  const game = openExample({ loseReply: true })
  t.after(() => game.close())
  const ref = game.delegate()
  for (const readOnly of [true, false]) {
    const dir = mkdtempSync(join(tmpdir(), 'interface-mcp-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const client = game.connect('Ada', !readOnly)
    const tools = openTools(client.dispatch, readOnly, client.onReset)
    t.after(() => tools.close())
    // list() forks synchronously before its first await. Restore the environment
    // immediately so only this child collects coverage.
    const previous = process.env.NODE_V8_COVERAGE
    let names: Promise<string[]>
    try {
      process.env.NODE_V8_COVERAGE = dir
      names = tools.list()
    } finally {
      if (previous === undefined) delete process.env.NODE_V8_COVERAGE
      else process.env.NODE_V8_COVERAGE = previous
    }
    assert.equal((await names).length, readOnly ? 9 : 18)
    for (const [name, args] of [
      [reads[0], { id: 'counter' }],
      [reads[1], { ref }],
      [reads[2], { id: 'scout' }],
    ] as const)
      assert.equal((await tools.call(name, args)).result?.structuredContent?.ok, true)
    const launch = await tools.call('everlight.run', { project })
    if (readOnly) {
      assert.equal(launch.error?.code, -32602)
      assert.equal((await tools.call(controls[0], use)).error?.code, -32602)
      assert.equal((await tools.call(controls[1], { ref })).error?.code, -32602)
    } else assert.equal(launch.result?.structuredContent?.ok, true)
    client.authenticate('Bo')
    await tools.close()
    await assert.rejects(tools.list(), /interface.unavailable/)
    const files = readdirSync(dir).filter((name) => name.startsWith('coverage-'))
    assert.equal(files.length, 1)
    type Script = { url: string; functions: { functionName: string; ranges: { count: number }[] }[] }
    const scripts: Script[] = JSON.parse(readFileSync(join(dir, files[0]), 'utf8')).result
    const state = scripts.find((s) => s.url.endsWith('/dist/core/declaration/state.js'))
    assert.ok(state)
    const counts = ['run', 'Live'].map(
      (name) => state.functions.find((f) => f.functionName === name)?.ranges[0].count,
    )
    assert.deepEqual(counts, readOnly ? [0, 0] : [1, 1])
    t.diagnostic(`readOnly=${readOnly}, run=${counts[0]}, Live=${counts[1]}`)
  }
  assert.equal(game.stats().submissions, 0)
  assert.equal(game.stats().confirmations, 0)
  assert.deepEqual(game.shop.counter.outputs, [2])
})

test('P2-A/D · the live registry and stdio expose matching public calls, independent of transport IDs', async (t) => {
  const calls: InterfaceCall[] = []
  const tools = openTools((call, medium, readOnly) => {
    calls.push(call)
    return { ok: true, value: { call, medium, readOnly } }
  }, false)
  t.after(() => tools.close())
  const names = await tools.list()
  assert.equal(names.length, 18)
  assert.deepEqual(
    names.filter((name) => name.includes('interface')),
    [...reads, ...controls],
  )
  const help = await tools.cli(['get', 'interface', '--help'])
  assert.equal(help.code, 0)
  assert.match(help.json.value.commands[0].summary, /target id/)
  assert.equal(calls.length, 0)
  const table: [string[], string, Record<string, unknown>, InterfaceCall][] = [
    [['get', 'interface'], reads[0], {}, { op: 'list' }],
    [['get', 'interface', 'scout'], reads[0], { id: 'scout' }, { op: 'get', id: 'scout' }],
    [['get', 'interface-request', 'q1'], reads[1], { ref: 'q1' }, { op: 'request', ref: 'q1' }],
    [
      ['get', 'interface-event', 'scout', '--after', 'c1'],
      reads[2],
      { id: 'scout', after: 'c1' },
      { op: 'events', id: 'scout', after: 'c1' },
    ],
    [run, controls[0], use, { op: 'run', ...use }],
    [['confirm', 'interface-request', 'q1'], controls[1], { ref: 'q1' }, { op: 'confirm', ref: 'q1' }],
  ]
  for (const [args, name, params, expected] of table) {
    const { code, json } = await tools.cli([...args, '--request-id', 'R1'])
    assert.equal(code, 0)
    assert.equal(json.requestId, 'R1')
    assert.deepEqual(json.value, { call: expected, medium: 'cli', readOnly: false })
    const { result } = await tools.call(name, params)
    assert.equal(result?.isError, false)
    assert.deepEqual(result?.structuredContent, {
      ok: true,
      value: { call: expected, medium: 'mcp', readOnly: false },
    })
    assert.deepEqual(JSON.parse(result!.content![0].text), result?.structuredContent)
  }
  assert.equal(calls.length, 12)
  const once = await tools.cli(['get', 'interface', '--read-only'])
  assert.equal(once.json.value.readOnly, true)
})

test('P2-B · read-only transport prevents control, user-selected identity and malformed input before dispatch', async (t) => {
  const calls: InterfaceCall[] = []
  const tools = openTools((call) => {
    calls.push(call)
    return { ok: true, value: {} }
  }, true)
  t.after(() => tools.close())
  const descriptors = await tools.describe()
  assert.equal(descriptors.length, 9)
  assert.deepEqual(
    descriptors.filter((d) => d.name.includes('interface')).map((d) => d.name),
    reads,
  )
  assert.ok(descriptors.every((d) => d.annotations.readOnlyHint))
  for (const name of [...controls, 'everlight.run', 'everlight.execute'])
    assert.equal((await tools.call(name, use)).error?.code, -32602)
  for (const args of [
    { subject: 'Bo' },
    { id: 'counter', session: 'shop' },
    { id: 'counter', op: 'run' },
  ]) {
    const { result } = await tools.call(reads[0], args)
    assert.equal(result?.isError, true)
    assert.deepEqual(result?.structuredContent, { ok: false, error: { code: 'schema.invalid' } })
  }
  const cases: [string[], string][] = [
    [run, 'permission.denied'],
    [['confirm', 'interface-request', 'q1'], 'permission.denied'],
    [['get', 'interface', '--peer', 'Bo'], 'option.unknown'],
    [['get', 'interface', '--session', 'shop'], 'context.session'],
    [['get', 'interface', '--room', 'shop'], 'option.unknown'],
    [['get', 'interface-event', 'scout', '--after', 'a', '--after', 'b'], 'option.duplicate'],
  ]
  for (const [args, error] of cases) {
    const { code, json } = await tools.cli(args)
    assert.equal(code, 1)
    assert.equal(json.error.code, error)
  }
  assert.deepEqual(calls, [])
  assert.ok((await tools.call(reads[0], {})).result?.structuredContent?.ok)
  assert.deepEqual(calls, [{ op: 'list' }])
})

test('P2-B · private error details and thrown exceptions never reach either reply', async (t) => {
  const tools = openTools((call) => {
    if (call.op === 'list') throw Error('internal.inventory cash=20')
    return {
      ok: false,
      error: {
        code: call.op === 'get' && call.id === 'counter' ? 'interface.stale' : 'internal.inventory',
        observed: { cash: 20 },
      },
    }
  }, false)
  t.after(() => tools.close())
  for (const id of [undefined, 'other', 'counter']) {
    const expected = id === 'counter' ? 'interface.stale' : 'interface.unavailable'
    const cli = await tools.cli(['get', 'interface', ...(id ? [id] : [])])
    const mcp = await tools.call(reads[0], id ? { id } : {})
    assert.equal(cli.code, 1)
    assert.equal(cli.json.error.code, expected)
    assert.deepEqual(mcp.result?.structuredContent, { ok: false, error: { code: expected } })
    assert.doesNotMatch(JSON.stringify([cli, mcp]), /internal\.inventory|observed|cash/)
  }
})

for (const medium of ['cli', 'mcp'] as const)
  test('P2-B · ' + medium + ' drops a reply when the binding changes inside dispatch', async (t) => {
    let reset: () => void
    let closed = 0
    const tools = openTools(
      () => {
        reset()
        return { ok: true, value: { cash: 20 } }
      },
      false,
      (fn) => {
        reset = fn
        return () => {
          closed++
        }
      },
    )
    t.after(() => tools.close())
    const read = () => (medium === 'cli' ? tools.cli(['get', 'interface']) : tools.call(reads[0], {}))
    await assert.rejects(read(), /interface.unavailable/)
    await assert.rejects(read(), /interface.unavailable/)
    assert.equal(closed, 1)
  })

test('P2-D · a process flag without trusted IPC cannot attach a live resource', () => {
  const result = spawnSync(
    process.execPath,
    ['artifacts/cli/dist/everlight.mjs', 'get', 'interface', '--json'],
    {
      env: { ...process.env, EVERLIGHT_INTERFACE_CHANNEL: '1' },
      encoding: 'utf8',
    },
  )
  assert.equal(result.status, 1)
  assert.equal(JSON.parse(result.stdout).error.code, 'resource.unknown')
})
