import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { parse } from 'yaml'

// Optional reference client. Keep the SDK in a separate npm prefix, outside
// the engine and its runtime dependencies. The server can also be a tarball
// installed by an independent consumer.
const tools = resolve(process.argv[2] ?? '.')
const load = createRequire(join(tools, 'package.json'))
const { Client } = load('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = load('@modelcontextprotocol/sdk/client/stdio.js')
const root = resolve(process.argv[3] ?? '.')
const server = join(root, 'scripts/runtime-mcp.mjs')
const sample = (path) => readFileSync(join(root, 'examples/multi-world-runtime', path), 'utf8')
const project = JSON.parse(sample('room.runtime.json'))
const program = JSON.parse(sample('room.requests.json'))
const suite = parse(sample('damage.tests.yaml'))
const report = {
  version: JSON.parse(readFileSync(join(tools, 'node_modules/@modelcontextprotocol/sdk/package.json')))
    .version,
}
async function connect(readOnly) {
  const client = new Client(
    { name: 'everlight-independent-check', version: '1.0.0' },
    { capabilities: {} },
  )
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [server, ...(readOnly ? ['--read-only'] : [])],
  })
  const calls = []
  try {
    await client.connect(transport)
    await client.ping()
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    assert.equal(new Set(names).size, names.length)
    assert.equal(tools.length, readOnly ? 6 : 13)
    if (readOnly) assert.ok(tools.every((t) => t.annotations?.readOnlyHint))
    async function call(verb, args = {}, expectError = false) {
      const res = await client.callTool({ name: 'everlight.' + verb, arguments: args })
      assert.equal(res.isError, expectError)
      assert.deepEqual(res.structuredContent, JSON.parse(res.content[0].text))
      calls.push(verb)
      return res.structuredContent
    }
    const schema = await call('get_schema', { id: 'runtimeQuery' })
    assert.ok(JSON.stringify(schema.value).includes('world.metrics'))
    const check = await call('validate', { project })
    const plan = await call('compile', { project })
    assert.equal(check.value.hash, plan.value.hash)
    const analysis = await call('analyze', { project, operation: program[0].operation })
    assert.equal(analysis.value.steps[0].op, 'world.step')
    await call('explain', { project, id: 'player' })
    assert.deepEqual((await call('diff', { before: project, after: project })).value, {
      changes: [],
      truncated: false,
    })
    if (readOnly) {
      await assert.rejects(
        client.callTool({ name: 'everlight.run', arguments: { project } }),
        /Unknown tool/,
      )
    } else {
      const initial = await call('run', { project })
      assert.equal(initial.value.revision, 0)
      const test = await call('run_tests', { suite })
      assert.equal(test.value.passed, true)
      assert.equal(test.value.cases[0].trace[0].values['player.health'], 80)
      assert.deepEqual((await call('observe')).value, initial.value)
      const results = []
      for (const { verb, ...input } of program) results.push((await call(verb, input)).value)
      assert.equal(results[2].steps, 10)
      assert.equal(results[2].status, 'running')
      assert.equal(results[3].revision, 1)
      assert.equal(
        (await call('apply', { change: program[1].change }, true)).error.code,
        'runtime.revision',
      )
      assert.deepEqual((await call('observe')).value, results[3])
      assert.deepEqual((await call('close')).value, { closed: true })
      assert.equal((await call('observe', {}, true)).error.code, 'runtime.session')
      assert.deepEqual((await call('run', { project })).value, initial.value)
      report.result = {
        steps: results[2].steps,
        state: results[2].status,
        revision: results[3].revision,
      }
    }
    assert.deepEqual([...new Set(calls.map((verb) => 'everlight.' + verb))].sort(), names.slice().sort())
    return { server: client.getServerVersion(), names, calls }
  } finally {
    await client.close()
  }
}
report.standard = await connect(false)
report.readOnly = await connect(true)
console.log(JSON.stringify(report, null, 2))
