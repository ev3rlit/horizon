import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.yaml': 'application/yaml',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
}
const limit = 8 * 1024 * 1024
function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}
function unavailable(code = 'world.offline') {
  return { ok: false, error: { code, kind: 'failure', phase: 'effect', context: {}, path: [] } }
}

// Only the game tab owns a simulation. The local broker forwards commands
// and committed observations, never snapshots of mutable execution objects.
export async function serveWorlds({
  port = 0,
  game = 'artifacts/multi-world-runtime/site',
  editor = 'packages/editor/dist',
  standalone = false,
} = {}) {
  const root = 'artifacts/multi-world-runtime'
  await mkdir(root, { recursive: true })
  const sockets = new WebSocketServer({ noServer: true, maxPayload: limit })
  const clients = new Set()
  const pending = new Map()
  const token = randomBytes(32).toString('hex')
  let owner,
    latest,
    sequence = 0
  const server = createServer(
    (req, res) =>
      void route(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(400)
        res.end()
      }),
  )
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const url = new URL('http://127.0.0.1:' + server.address().port + '/')
  let directory, session
  async function releaseDescriptor() {
    if (!directory) return
    try {
      await unlink(session)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    // Never remove other files a user may have placed alongside the descriptor.
    try {
      await rmdir(directory)
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
    }
  }
  try {
    directory = await mkdtemp(root + '/live-')
    session = join(directory, 'session.json')
    await writeFile(
      session,
      JSON.stringify({ kind: 'everlight.live-worlds', version: 1, port: Number(url.port), token }),
      { mode: 0o600, flag: 'wx' },
    )
  } catch (error) {
    sockets.close()
    server.close()
    if (error.code !== 'EEXIST') await releaseDescriptor()
    throw error
  }

  function forward(command, source, respond) {
    if (owner?.readyState !== WebSocket.OPEN) return respond(unavailable())
    if (pending.size >= 128) return respond(unavailable('world.capacity'))
    const request = ++sequence
    const timer = setTimeout(() => finish(unavailable('world.timeout')), 10000)
    function finish(result) {
      if (!pending.delete(request)) return
      clearTimeout(timer)
      respond(result)
    }
    pending.set(request, finish)
    send(owner, { type: 'command', request, command, source })
  }

  async function route(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    const fail = (status) => res.writeHead(status).end()
    if (req.headers.host !== url.host) return fail(403)
    const path = new URL(req.url, url).pathname
    if (path === '/api/worlds') {
      if (req.method !== 'POST' || req.headers.origin || req.headers.authorization !== 'Bearer ' + token)
        return fail(403)
      if (req.headers['content-type'] !== 'application/json') return fail(415)
      let size = 0
      const chunks = []
      for await (const bytes of req) {
        size += bytes.length
        if (size > limit) return fail(413)
        chunks.push(bytes)
      }
      const command = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      forward(command, 'cli', (result) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(result))
      })
      return
    }
    if (req.method !== 'GET') return fail(405)
    const editing = path.startsWith('/editor/')
    const directory = resolve(editing ? editor : game)
    const requested = decodeURIComponent(path.slice(editing ? 8 : 1)) || 'index.html'
    const file = resolve(directory, requested)
    const mime = types[extname(file)]
    if (!mime || relative(directory, file).startsWith('..')) return fail(404)
    let body = await readFile(file).catch(() => null)
    if (!body) return fail(404)
    if (requested === 'index.html' && !standalone)
      body = body.toString().replace('<head>', '<head><meta name="everlight-live" content="local">')
    res.writeHead(200, { 'Content-Type': mime })
    res.end(body)
  }
  function broadcast(message) {
    for (const client of clients) if (client.bufferedAmount < limit / 4) send(client, message)
  }
  server.on('upgrade', (req, stream, head) => {
    const isGame = req.url === '/bridge/game'
    if (
      req.headers.host !== url.host ||
      req.headers.origin !== url.origin ||
      (!isGame && req.url !== '/bridge/editor') ||
      (isGame && owner)
    ) {
      stream.destroy()
      return
    }
    sockets.handleUpgrade(req, stream, head, (peer) => {
      if (isGame) owner = peer
      else {
        clients.add(peer)
        if (latest) send(peer, latest)
      }
      peer.on('error', () => peer.terminate())
      peer.on('close', () => {
        clients.delete(peer)
        if (owner !== peer) return
        owner = undefined
        latest = undefined
        for (const finish of pending.values()) finish(unavailable())
        // Do not carry a selection or queued control over to another lifetime.
        for (const client of clients) client.close(1001, 'World closed')
      })
      peer.on('message', (raw) => {
        try {
          const m = JSON.parse(raw.toString())
          if (peer === owner) {
            if (m.type === 'frame') {
              latest = m
              broadcast(m)
            } else if (m.type === 'reply') pending.get(m.request)?.(m.result)
          } else if (!isGame && m.type === 'command' && Number.isSafeInteger(m.request))
            forward(m.command, 'editor', (result) =>
              send(peer, { type: 'reply', request: m.request, result }),
            )
        } catch {
          peer.close(1003, 'Malformed message')
        }
      })
    })
  })
  // An inactive game tab may have no animation frames while the editor is
  // foregrounded. The owner uses this pulse only while hidden.
  const pulse = setInterval(() => {
    if (owner && owner.bufferedAmount < limit / 4) send(owner, { type: 'pulse' })
  }, 1000 / 30)
  async function shutdown() {
    clearInterval(pulse)
    for (const finish of pending.values()) finish(unavailable())
    for (const peer of sockets.clients) peer.terminate()
    sockets.close()
    const stopped = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await stopped
    await releaseDescriptor()
  }
  let closing
  return { url, session, close: () => (closing ??= shutdown()) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // npm may relay an interrupt that the terminal already sent directly.
  // Keep every handler installed through asynchronous descriptor cleanup.
  const { promise: stopped, resolve: stop } = Promise.withResolvers()
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  process.on('SIGHUP', stop)
  const lab = process.argv.includes('--lab')
  const standalone = lab || process.argv.includes('--portals')
  const host = await serveWorlds({ port: Number(process.env.WORLD_PORT ?? 0), standalone })
  const portals = '두 세계의 문 · 포탈 데모 ' + host.url.href + 'portals.html'
  const laboratory = '멀티월드 실험실 ' + host.url.href + 'lab.html'
  if (lab) console.log(laboratory)
  else if (standalone) console.log(portals)
  else {
    console.log('전투와 장비 창을 먼저 엽니다. ' + host.url.href)
    console.log('같은 실행을 에디터로 봅니다. ' + host.url.href + 'editor/?sample=worlds')
    console.log(portals)
    console.log(laboratory)
    console.log(
      'node artifacts/cli/dist/everlight.mjs list live-worlds --live ' + host.session + ' --json',
    )
  }
  await stopped
  await host.close()
}
