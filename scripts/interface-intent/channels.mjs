// Each process is bound to a single authenticated audience. Serve stdio only
// to its caller, and never move a live child across an authentication change.
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

const stale = () => ({
  ok: false,
  error: { kind: 'rejection', code: 'interface.stale', phase: 'runtime', path: [], context: {} },
})

function channel(binding, entry, args) {
  const { connection } = binding
  const epoch = connection.epoch()
  const revoked = () => connection.epoch() !== epoch
  const child = fork(new URL(entry, import.meta.url), args, { silent: true, execArgv: [] })
  const kill = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  const unsubscribe = connection.onInvalidate(kill)
  const done = Promise.all([once(child, 'exit'), once(child.stdout, 'end'), once(child.stderr, 'end')])
    .then(([[code]]) => code)
    .finally(unsubscribe)
  child.stdin.on('error', kill)
  child.on('message', (message) => {
    if (revoked()) return kill()
    const deliver = binding.prepare(message)
    queueMicrotask(() => {
      if (revoked() || !child.connected) return kill()
      child.send(deliver(), (error) => {
        if (error) kill()
      })
    })
  })
  async function wait(promise) {
    const timer = setTimeout(kill, 30_000)
    try {
      return await promise
    } finally {
      clearTimeout(timer)
    }
  }
  return { child, revoked, wait, done }
}

/** Run the built CLI with this host's inherited IPC channel and capture its JSON envelope. */
export async function runCli(binding, args) {
  const { child, revoked, wait, done } = channel(
    binding,
    '../../artifacts/cli/dist/everlight.mjs',
    args.includes('--json') ? args : [...args, '--json'],
  )
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (text) => (stdout += text))
  child.stderr.setEncoding('utf8').on('data', (text) => (stderr += text))
  child.stdin.end()
  const code = await wait(done)
  if (revoked()) {
    const response = { protocolVersion: '1', requestId: null, ...stale() }
    return { code: 1, stdout: JSON.stringify(response) + '\n', stderr: '', response }
  }
  if (code === null || !stdout) throw Error('Interface CLI unavailable')
  return { code, stdout, stderr, response: JSON.parse(stdout) }
}

function staleReply(id) {
  const body = stale()
  const result = {
    isError: true,
    structuredContent: body,
    content: [{ type: 'text', text: JSON.stringify(body) }],
  }
  return { jsonrpc: '2.0', id, result }
}

/** Open an isolated Interface MCP server for ordered requests on one live owner. */
export async function openMcp(binding, readOnly = false) {
  const flags = readOnly ? ['--interface', '--read-only'] : ['--interface']
  const { child, revoked, wait, done } = channel(binding, '../runtime-mcp.mjs', flags)
  child.stderr.resume()
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  let sequence = 0
  let closed = false
  let queue = Promise.resolve()
  const send = (body) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n')
  function request(method, params) {
    const id = ++sequence
    const pending = queue.then(async () => {
      if (revoked()) return staleReply(id)
      if (closed || !child.connected) throw Error('Interface MCP unavailable')
      send({ id, method, params })
      const line = await wait(lines.next())
      if (revoked()) return staleReply(id)
      if (line.done) throw Error('Interface MCP unavailable')
      const reply = JSON.parse(line.value)
      if (reply.id !== id || reply.jsonrpc !== '2.0') throw Error('Unexpected MCP response')
      return reply
    })
    queue = pending.then(
      () => {},
      () => {},
    )
    return pending
  }
  async function close() {
    if (!closed) {
      closed = true
      child.stdin.end()
    }
    await wait(done)
  }
  try {
    const init = await request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'everlight-interface', version: '1' },
    })
    if (!revoked()) {
      if (!init.result?.capabilities?.tools) throw Error('Missing MCP tools')
      send({ method: 'notifications/initialized' })
    }
    return {
      async list() {
        const reply = await request('tools/list')
        return revoked() ? [] : reply.result.tools
      },
      call(name, args = {}) {
        return request('tools/call', { name, arguments: args })
      },
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}
