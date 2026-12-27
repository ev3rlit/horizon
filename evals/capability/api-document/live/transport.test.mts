/** Opt-in loopback test. Uses an empty home, no account, no credentials and no AI. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { binary, defaultBinary, effort, model } from './codex.mts'

const skip = process.env.EVERLIGHT_CODEX_LOOPBACK !== '1'
test(
  'pinned Codex sends one request per sample even on a tool attempt, 503, broken stream or timeout',
  { skip, timeout: 90000 },
  async (t) => {
    const { path } = binary(defaultBinary)
    const root = mkdtempSync(join(tmpdir(), 'api-loopback-'))
    const home = join(root, 'home'),
      cli = join(home, '.codex'),
      cwd = join(root, 'empty')
    mkdirSync(cli, { recursive: true })
    mkdirSync(cwd)
    let requests = 0
    let kind = 'text'
    const server = createServer(async (req, res) => {
      if (!req.url?.endsWith('/responses')) {
        res.writeHead(404)
        res.end()
        return
      }
      requests++
      assert.equal(req.headers.authorization, undefined)
      const parts = []
      for await (const part of req) parts.push(part)
      const body = JSON.parse(Buffer.concat(parts).toString())
      assert.equal(body.model, model)
      assert.equal(body.reasoning.effort, effort)
      if (kind === '503') {
        res.writeHead(503)
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const id = 'resp-' + requests
      const event = (type: string, data: object) =>
        res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n')
      event('response.created', { response: { id, model, status: 'in_progress', output: [] } })
      if (kind === 'broken') {
        res.end()
        return
      }
      const item =
        kind === 'tool'
          ? {
              id: 'call1',
              type: 'function_call',
              call_id: 'call_1',
              name: 'ghost',
              arguments: '{}',
              status: 'completed',
            }
          : {
              id: 'msg1',
              type: 'message',
              role: 'assistant',
              status: 'completed',
              phase: 'final_answer',
              content: [{ type: 'output_text', text: 'ok', annotations: [] }],
            }
      event('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress' } })
      if (kind !== 'tool')
        event('response.output_text.delta', {
          item_id: item.id,
          output_index: 0,
          content_index: 0,
          delta: 'ok',
        })
      if (kind === 'slow') return // Leave one response unfinished even after its first delta.
      event('response.output_item.done', { output_index: 0, item })
      event('response.completed', {
        response: {
          id,
          model,
          status: 'completed',
          output: [item],
          usage: {
            input_tokens: 10000,
            input_tokens_details: { cached_tokens: 9000 },
            output_tokens: 50,
            total_tokens: 10050,
            output_tokens_details: { reasoning_tokens: 12 },
          },
        },
      })
      res.end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const config = [
      'model_provider="fixture"',
      'model="' + model + '"',
      'model_reasoning_effort="medium"',
      'web_search="disabled"',
      'approval_policy="never"',
      'sandbox_mode="read-only"',
      'features.shell_tool=false',
      'features.plugins=false',
      'features.apps=false',
      'features.memories=false',
      'agents.enabled=false',
      'features.hooks=false',
      'analytics.enabled=false',
      'features.enable_request_compression=false',
      'model_providers.fixture.name="Loopback"',
      'model_providers.fixture.requires_openai_auth=false',
      'model_providers.fixture.request_max_retries=0',
      'model_providers.fixture.stream_max_retries=0',
      'model_providers.fixture.wire_api="responses"',
      'model_providers.fixture.supports_websockets=false',
      'model_providers.fixture.base_url="http://127.0.0.1:' + address.port + '/v1"',
    ]
    writeFileSync(join(cli, 'config.toml'), config.join('\n'))
    const child = spawn(path, ['app-server', '--stdio'], {
      cwd,
      env: {
        HOME: home,
        CODEX_HOME: cli,
        TMPDIR: root,
        PATH: '/usr/bin:/bin',
        LANG: 'en_US.UTF-8',
        RUST_LOG: 'error',
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    t.after(() => {
      child.kill('SIGKILL')
      server.closeAllConnections()
      server.close()
      rmSync(root, { recursive: true, force: true })
    })
    type Message = Record<string, any>
    const pending = new Map<number, (msg: Message) => void>()
    let id = 0
    const rpc = (method: string, params: object) =>
      new Promise<Message>((resolve) => {
        pending.set(++id, resolve)
        child.stdin.write(JSON.stringify({ method, params, id }) + '\n')
      })
    let completed!: (id: string) => void
    const turn = new Promise<string>((resolve) => {
      completed = resolve
    })
    createInterface({ input: child.stdout }).on('line', (line) => {
      const msg = JSON.parse(line)
      if (msg.method === 'turn/completed') completed(msg.params.turn.id)
      pending.get(msg.id)?.(msg)
      pending.delete(msg.id)
    })
    await rpc('initialize', {
      clientInfo: { name: 'everlight_fixture', version: '1' },
      capabilities: { experimentalApi: true },
    })
    child.stdin.write('{"method":"initialized","params":{}}\n')
    const start = await rpc('thread/start', {
      cwd,
      environments: [],
      approvalPolicy: 'never',
      sandbox: 'read-only',
      model,
      modelProvider: 'fixture',
      allowProviderModelFallback: false,
      dynamicTools: [],
    })
    const threadId = start.result.thread.id
    await rpc('thread/shellCommand', { threadId, command: '/usr/bin/true', timeoutMs: 3000 })
    const expectedTurnId = await turn
    for (const scenario of ['text', 'tool', '503', 'broken', 'slow']) {
      kind = scenario
      const before = requests
      const started = performance.now()
      const reply = await rpc('thread/sample', {
        threadId,
        expectedTurnId,
        model,
        effort,
        prompt: 'Return ok.',
        stream: scenario === 'slow',
        disableMcp: true,
      })
      assert.equal(requests, before + 1)
      if (kind === 'text' || kind === 'tool') {
        assert.equal(reply.result.text, kind === 'tool' ? null : 'ok')
        assert.deepEqual(
          [reply.result.inputTokens, reply.result.cachedInputTokens, reply.result.outputTokens],
          [10000, 9000, 50],
        )
      } else {
        assert.ok(reply.error)
        if (kind === 'slow') {
          assert.match(reply.error.message, /sample timed out/)
          t.diagnostic('timeout after ' + Math.round(performance.now() - started) + ' ms')
        }
      }
    }
  },
)
