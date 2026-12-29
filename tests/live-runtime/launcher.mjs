import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { lstat, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design.ts'
import { createLiveModel } from '../../packages/editor/src/live/documents.ts'
import { exportSlots } from '../../scripts/live/export.mjs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'node:net'
import { connectLive } from '../../scripts/live/client.mjs'

async function launch(t, args = []) {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'scripts/live-editor.mjs', '--port', String(port), '--api', 'webgl2', ...args],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const exit = once(child, 'exit')
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGTERM')
    await exit
  })
  let file
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith('SESSION=')) {
      file = line.slice(8)
      break
    }
  }
  assert(file)
  const origin = 'http://127.0.0.1:' + port

  return { origin, file, child, exit }
}

test(
  'Canvas launcher · private descriptor, read-only viewer, writer changes and graceful shutdown',
  { timeout: 60000 },
  async (t) => {
    const { origin, file, child, exit } = await launch(t)
    const html = await (await fetch(origin + '/?sample=live-canvas')).text()
    assert.match(html, /name="everlight-live" content="canvas"/)
    assert(!html.includes(file))
    const client = await connectLive(file, 'http')
    t.after(() => client.close())
    assert.equal((await fetch(origin + '/api/live-ticket', { method: 'POST' })).status, 403)
    const response = await fetch(origin + '/api/live-ticket', {
      method: 'POST',
      headers: { origin, 'Sec-Fetch-Site': 'same-origin' },
    })
    assert.equal(response.status, 200)
    const ticket = await response.json()
    const ws = new (await import('ws')).WebSocket('ws://127.0.0.1:' + ticket.port + '/bridge/live', {
      origin,
    })
    t.after(() => ws.terminate())
    await once(ws, 'open')
    let id = 0
    async function call(method, params) {
      ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'live.' + method, id: ++id, params }))
      return JSON.parse((await once(ws, 'message'))[0])
    }
    assert((await call('attach', { token: ticket.ticket })).result)
    const [{ target, writer, allowed }] = (await call('list', {})).result.targets
    assert(!allowed.includes('apply'))
    const open = { target, changeId: { writer, sequence: 1 }, baseRevision: null, open: {} }
    assert.equal((await call('apply', open)).error.data.code, 'live.denied')
    const operation = {
      kind: 'display',
      view: 'test',
      revision: null,
      inputVersion: 0,
      device: 1,
      frame: 1,
      phase: 'confirmed',
    }
    assert.equal(
      (await call('execute', { target, changeId: open.changeId, operation })).result.status,
      'applied',
    )
    assert.equal((await client.call('live.observe', { target })).views.length, 1)
    ws.close()
    await once(ws, 'close')
    // The client's close event may precede the server processing the final TCP packet.
    let value = await client.call('live.observe', { target })
    for (let retry = 0; value.views.length && retry < 50; retry++) {
      await delay(10)
      value = await client.call('live.observe', { target })
    }
    assert.equal(value.views.length, 0)
    assert.equal(value.nextSequence, 1)
    client.close()
    child.kill('SIGTERM')
    assert.equal((await exit)[0], 143) // Vite reports SIGTERM after awaiting closeServer
    await assert.rejects(lstat(file), { code: 'ENOENT' })
  },
)

test(
  'Canvas launcher · --open infers EMBER from an exported package, preserves edits, starts fresh history',
  { timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'ember-reopen-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const model = createLiveModel({ id: 'ember', open: motorcycleProject('finish') })
    t.after(model.close)
    await model.apply({ target: { generation: 1 }, baseRevision: 0, values: { lampHeight: 885 } })
    const { file: name } = await exportSlots(root).write(model, {
      baseRevision: 1,
      expected: null,
      slot: 'ember',
      format: 'model.package',
    })
    const { origin, file } = await launch(t, ['--open', join(root, name)])
    const html = await (await fetch(origin + '/?sample=live-canvas')).text()
    assert.match(html, /data-model="ember"/)
    assert(!html.includes(root))
    const client = await connectLive(file, 'http')
    t.after(() => client.close())
    const [{ target }] = (await client.call('live.list')).targets
    assert.equal(target.id, 'ember')
    const state = await client.call('live.observe', { target })
    assert.equal(state.values.lampHeight, 885)
    assert.equal(state.digest, model.observe().digest)
    assert.equal(state.revision, 0)
    assert.equal(state.canUndo, false)
  },
)
