import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { WebSocket } from 'ws'
import { parse } from 'yaml'
import { runtime, world, random, snapshot, sequence } from 'everlight-engine'
import { serveWorlds } from '../examples/multi-world-runtime/serve.mjs'

// Simulate only the two transport peers here. The production-browser suite
// sends the same packets from real game and editor pages.
const source = parse(await readFile('examples/multi-world-runtime/project.yaml', 'utf8'))
const project = runtime.from(
  { ...source, routes: [] },
  world.instance('game', 'battle', random.seed(71)),
)
const session = runtime.run(project)
const live = runtime.host(session)
const h = live.list()[0]
const manager = runtime.manage(session)
const host = await serveWorlds()
const origin = host.url.origin
const url = origin.replace('http:', 'ws:') + '/bridge/'
function client(kind) {
  return new WebSocket(url + kind, { origin })
}
async function cli(...args) {
  const input = typeof args.at(-1) === 'object' ? JSON.stringify(args.pop()) : undefined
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
  child.stdin.end(input)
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
  const respond = (data) => {
    const m = JSON.parse(data)
    if (m.type === 'command') {
      const result = manager.dispatch(m.command, m.source)
      main.send(JSON.stringify({ type: 'reply', request: m.request, result }))
      main.send(JSON.stringify({ type: 'frame', frame: manager.frame() }))
    }
  }
  main.on('message', respond)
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
  const send = (command) => cli('send', 'live-world', '--file', '-', command)
  await send({ op: 'post', target: h, event: 'equip', entity: 'Knight', value: { helm: 2 } })
  const saved = await cli('snapshot', 'live-world', 'game@1')
  assert.equal(saved.inbox[0].value.helm, 2)
  const copy = await send({ op: 'restore', source: saved, id: 'copy' })
  const equipped = await cli('step', 'live-world', 'copy@' + copy.handle.generation, '--ticks', '1')
  assert.equal(equipped.values['Knight.equipped'], 1)
  assert.deepEqual(await cli('snapshot', 'live-world', 'game@1'), saved)

  const pinned = world.ref(h.id, h.generation)
  assert.equal((await cli('observe', 'live-world', '--read-only')).revision, 0)
  const edit = await cli('apply', 'live-world', '--file', '-', {
    baseRevision: 0,
    patch: [
      { op: 'replace', path: '/instances/game/state', value: 'paused' },
      { op: 'replace', path: '/instances/game/clock/hz', value: 30 },
    ],
  })
  assert.equal(edit.revision, 1)
  assert.equal(manager.frame().declaration.revision, 1)
  await cli(
    'execute',
    'live-world',
    '--file',
    '-',
    sequence(world.step(pinned, 3), snapshot.capture(pinned, 'edited')),
  )
  assert.equal(manager.saved('edited').clock.steps, 16)
  const checked = await cli('query', 'live-world', '--read-only', '--file', '-', world.inspect(pinned))
  assert.equal(checked.clock.hz, 30)
  assert.equal(checked.steps, 16)
  assert.deepEqual(checked, live.inspect(h))

  // Disconnect the owner mid-command. Neither the pending operation nor
  // the editor selection may silently move to another game tab.
  main.off('message', respond)
  const disconnected = once(editor, 'close', { signal: AbortSignal.timeout(15000) })
  const received = new Promise((resolve) =>
    main.on('message', (data) => {
      if (JSON.parse(data).type === 'command') resolve()
    }),
  )
  const pending = fetch(origin + '/api/worlds', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + descriptor.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: 'resume', target: h }),
    signal: AbortSignal.timeout(15000),
  })
  await Promise.race([received, pending.then(() => assert.fail('premature response'))])
  main.close()
  assert.equal((await (await pending).json()).error.code, 'world.offline')
  assert.equal((await disconnected)[0], 1001)
  assert.equal(live.inspect(h).status, 'paused')
  console.log(
    JSON.stringify({
      source: 'built CLI + socket peers',
      id: h,
      steps: step.result.value.steps,
      time: step.result.value.time,
      status: step.result.value.status,
      restoredEquipment: equipped.values['Knight.equipped'],
      disconnected: true,
    }),
  )
} finally {
  await host.close()
  runtime.close(session)
}

await assert.rejects(stat(host.session), { code: 'ENOENT' })
await assert.rejects(stat(dirname(host.session)), { code: 'ENOENT' })
await host.close()

// A terminal interrupt can reach the process directly and again via npm
// while the server is still closing sockets and removing the descriptor.
if (process.platform !== 'win32') {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const child = spawn(process.execPath, ['examples/multi-world-runtime/serve.mjs'], {
      env: { ...process.env, WORLD_PORT: '0' },
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 15000,
    })
    const closed = once(child, 'close')
    let log = '',
      session
    for await (const chunk of child.stdout) {
      log += chunk
      session = log.match(/--live (\S+) --json/)?.[1]
      if (!session) continue
      assert.equal((await stat(session)).mode & 0o777, 0o600)
      child.kill(signal)
      if (signal === 'SIGINT') {
        for (let i = 0; i < 8; i++) {
          await new Promise(setImmediate)
          if (!existsSync(session) || !child.kill(signal)) break
        }
      }
      break
    }
    assert.ok(session, log)
    const result = await closed
    assert.deepEqual(result, [0, null], signal)
    await assert.rejects(stat(dirname(session)), { code: 'ENOENT' })
  }
}
