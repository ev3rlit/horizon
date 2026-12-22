import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, stat } from 'node:fs/promises'
import { WebSocket } from 'ws'
import { parse } from 'yaml'
import { compileWorlds, manageWorlds } from 'everlight-engine/worlds'
import { serveWorlds } from '../examples/multi-world-runtime/serve.mjs'

// Simulate only the two transport peers here. The production-browser suite
// sends the same packets from real game and editor pages.
const project = compileWorlds(parse(await readFile('examples/multi-world-runtime/project.yaml', 'utf8')))
const live = project.create()
const h = live.instantiate('battle', 'game', 71)
live.start(h)
const manager = manageWorlds(live)
const host = await serveWorlds()
const origin = host.url.origin
const url = origin.replace('http:', 'ws:') + '/bridge/'
function client(kind) {
  return new WebSocket(url + kind, { origin })
}
async function cli(...args) {
  const child = spawn(process.execPath, [
    'artifacts/cli/dist/everlight.mjs',
    ...args,
    '--live',
    host.session,
    '--json',
  ])
  const stdout = [],
    stderr = []
  child.stdout.on('data', (chunk) => stdout.push(chunk))
  child.stderr.on('data', (chunk) => stderr.push(chunk))
  const [status] = await once(child, 'close')
  assert.equal(status, 0, Buffer.concat([...stderr, ...stdout]).toString())
  return JSON.parse(Buffer.concat(stdout)).value
}
try {
  assert.equal((await stat(host.session)).mode & 0o777, 0o600)
  assert.equal((await fetch(origin + '/api/worlds', { method: 'POST', body: '{}' })).status, 403)
  const descriptor = JSON.parse(await readFile(host.session, 'utf8'))
  const offline = await fetch(origin + '/api/worlds', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + descriptor.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: 'list' }),
  })
  assert.equal((await offline.json()).error.code, 'world.offline')
  const main = client('game')
  await once(main, 'open')
  main.on('message', (data) => {
    const m = JSON.parse(data)
    if (m.type === 'command') {
      const result = manager.dispatch(m.command, m.source)
      main.send(JSON.stringify({ type: 'reply', request: m.request, result }))
      main.send(JSON.stringify({ type: 'frame', frame: manager.frame() }))
    }
  })
  assert.deepEqual((await cli('pause', 'live-world', 'game@1')).handle, h)
  const editor = client('editor')
  await once(editor, 'open')
  const response = new Promise((resolve) =>
    editor.on('message', (data) => {
      const msg = JSON.parse(data)
      if (msg.type === 'reply' && msg.request === 7) resolve(msg)
    }),
  )
  editor.send(
    JSON.stringify({ type: 'command', request: 7, command: { op: 'step', target: h, count: 13 } }),
  )
  const timeout = AbortSignal.timeout(15000)
  const step = await Promise.race([
    response,
    once(timeout, 'abort').then(() => {
      throw Error('editor timed out')
    }),
  ])
  assert.equal(step.result.ok, true)
  assert.deepEqual(await cli('inspect', 'live-world', 'game@1'), step.result.value)
  assert.deepEqual(
    manager.frame().history.map((item) => item.source),
    ['cli', 'editor'],
  )
  console.log(
    JSON.stringify({
      source: 'built CLI + socket peers',
      id: h,
      steps: step.result.value.steps,
      time: step.result.value.time,
      status: step.result.value.status,
    }),
  )
  main.close()
  editor.close()
} finally {
  await host.close()
  live.close()
}

await assert.rejects(stat(host.session), { code: 'ENOENT' })
