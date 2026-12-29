/** Exercise the actual editor client, Vite ticket endpoint and host sockets independently of GPU rendering. */
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'vite'
import WS from 'ws'
import { startLiveHost } from '../../scripts/live-host.mjs'
import { connectLive } from '../../scripts/live/client.mjs'
import { follow } from '../../packages/editor/src/live/client.ts'
import { projection } from '../../packages/editor/src/live/projection.ts'
import { ui } from 'everlight-engine/ui'

const port = 23745,
  origin = 'http://127.0.0.1:' + port
const host = await startLiveHost({ profile: 'editor-game', listen: ['http', 'ws'], origin })
const previous = { fetch, WebSocket, window: globalThis.window, session: process.env.LIVE_SESSION }
const clients = [],
  sockets = []
const mirror = projection()
let server, author
try {
  process.env.LIVE_SESSION = host.file
  server = await createServer({
    configFile: resolve('packages/editor/vite.config.ts'),
    server: { port, hmr: false },
    logLevel: 'error',
  })
  await server.listen()
  assert.equal((await fetch(origin + '/@fs/' + resolve(host.file))).status, 403)
  assert.equal((await fetch(origin + '/api/live-ticket', { method: 'POST' })).status, 403)
  author = await connectLive(host.file, 'http')
  // Only browser-provided relative URL and Origin are supplied by this Node harness.
  globalThis.window = globalThis
  globalThis.fetch = (url, options) =>
    url === '/api/live-ticket'
      ? previous.fetch(origin + url, {
          ...options,
          headers: { origin, 'sec-fetch-site': 'same-origin' },
        })
      : previous.fetch(url, options)
  globalThis.WebSocket = class extends WS {
    constructor(url) {
      super(url, { origin })
      sockets.push(this)
    }
  }
  const followTarget = async (kind, id) => {
    let snapshot, problem
    const live = follow(
      kind,
      id,
      (s) => {
        snapshot = s
        problem = undefined
      },
      (error) => {
        problem = error
      },
    )
    clients.push(live)
    const until = async (predicate) => {
      for (let i = 0; i < 500; i++) {
        if (snapshot && predicate(snapshot)) return snapshot
        await wait(30)
      }
      throw problem ?? Error('No matching observation for ' + id)
    }
    const first = await until(() => true)
    return { live, first, until }
  }
  const model = await followTarget('model', 'talus')
  const target = model.first.target
  const doc = await mirror.update(model.first, model.live)
  assert.equal(doc.read().values.bedLength, 2080)
  await author.call('live.apply', {
    target,
    baseRevision: 0,
    changeId: { writer: 'rule', sequence: 1 },
    values: { bedLength: 1780 },
  })
  const external = await model.until((s) => s.revision === 1)
  assert.equal(await mirror.update(external, model.live), doc)
  await model.live.apply({ values: { bedDepth: 515 } })
  const edited = await model.until((s) => s.revision === 2)
  assert.equal(await mirror.update(edited, model.live), doc)
  const read = () => author.call('live.observe', { target })
  const actual = await read()
  assert.deepEqual([actual.values.bedLength, actual.values.bedDepth], [1780, 515])
  assert.equal(actual.digest, doc.read().source.digest)
  await model.live.execute({
    kind: 'display',
    phase: 'confirmed',
    view: 'external',
    revision: 2,
    inputVersion: 3,
    device: 1,
    frame: 1,
  })
  assert.equal((await read()).views.length, 1)
  const closed = once(sockets[0], 'close')
  sockets[0].close()
  await closed
  const recovered = await model.until((s) => s.writer !== edited.writer)
  assert.equal(recovered.revision, 2)
  assert.deepEqual(recovered.views, [])
  const widget = await followTarget('ui', 'paired')
  const values = async (n, v) => {
    const s = await widget.until((s) => s.inputVersion === n)
    assert.deepEqual(s.meters, [75, 75, v])
  }
  await values(0, 10)
  await widget.live.apply({
    proposal: {
      scope: 'definition',
      path: ['body', 'children', 'comparison', 'inputs', 'b'],
      before: ui.input('current'),
      after: ui.input('selected'),
    },
  })
  await values(1, 40)
  await widget.live.execute({ kind: 'input', id: 'selected', value: 60 })
  await values(2, 60)
  await widget.live.apply({ history: 'undo' })
  await values(3, 10)
  await widget.live.apply({ history: 'redo' })
  await values(4, 60)
  console.log(
    'PASS real ticket + WebSocket client, HTTP edits, projection, reconnect, display cleanup, widget 10→40→60→10→60',
  )
} finally {
  for (const client of clients) client.close()
  mirror.close()
  globalThis.WebSocket = previous.WebSocket
  globalThis.fetch = previous.fetch
  globalThis.window = previous.window
  if (previous.session === undefined) delete process.env.LIVE_SESSION
  else process.env.LIVE_SESSION = previous.session
  author?.close()
  await server?.close()
  await host.close()
}
