// Structural control only. Collect the executed JS module graph without timing a sample.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = 'artifacts/cli/dist/everlight.mjs'
const mcp = 'scripts/runtime-mcp.mjs'
const parent = 'artifacts/interface-intent'
mkdirSync(parent, { recursive: true })

async function inspect(entry, args, bound = false) {
  const coverage = mkdtempSync(join(parent, 'startup-'))
  try {
    const env = { ...process.env, NODE_V8_COVERAGE: coverage }
    delete env.EVERLIGHT_INTERFACE_CHANNEL
    if (bound) env.EVERLIGHT_INTERFACE_CHANNEL = '1'
    const child = fork(entry, args, { silent: true, execArgv: [], env })
    let response = '',
      error = ''
    child.stdout.setEncoding('utf8').on('data', (s) => (response += s))
    child.stderr.setEncoding('utf8').on('data', (s) => (error += s))
    const done = once(child, 'close')
    const handshake = [
      {
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'module-check', version: '1' },
        },
      },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list', params: {} },
    ]
      .map((body) => JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n')
      .join('')
    child.stdin.end(entry === mcp ? handshake : '')
    const [code] = await done
    assert.equal(code, 0, error)
    assert.equal(error, '')
    const body = JSON.parse(response.trimEnd().split('\n').at(-1))
    if (entry === cli) {
      assert.ok(body.ok)
      assert.ok(
        body.value.commands.length && body.value.commands.every((c) => c.kind.startsWith('interface')),
      )
    } else {
      assert.ok(body.result.tools.length)
      assert.ok(body.result.tools.every((tool) => tool.name.startsWith('everlight.interface_')))
    }
    const files = new Set()
    for (const name of readdirSync(coverage)) {
      const { result } = JSON.parse(readFileSync(join(coverage, name), 'utf8'))
      for (const { url } of result) if (url.startsWith('file:')) files.add(fileURLToPath(url))
    }
    const count = (fragment) => [...files].filter((path) => path.includes(fragment)).length
    assert.equal(count('/' + entry), 1)
    return {
      modules: files.size,
      core: count('/dist/core/'),
      cli: count('/artifacts/cli/dist/'),
      schemas: count('/dist/core/schemas/'),
      testing: count('/dist/core/testing/'),
      workspace: count('/artifacts/cli/dist/workspace.mjs'),
    }
  } finally {
    rmSync(coverage, { recursive: true, force: true })
  }
}

const stats = {
  source: await inspect(cli, ['--help', '--json']),
  bound: await inspect(cli, ['--help', '--json'], true),
  mcp: await inspect(mcp, ['--interface']),
}
console.log(JSON.stringify(stats, null, 2))
for (const { core, schemas, testing, workspace } of Object.values(stats)) {
  assert.ok(core > 0)
  assert.deepEqual({ schemas, testing, workspace }, { schemas: 0, testing: 0, workspace: 0 })
}
