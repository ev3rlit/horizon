import { createServer } from 'node:http'
import { once } from 'node:events'
import { limit } from './descriptor.mjs'
import { decode } from './lines.mjs'
import { openPeer } from './peer.mjs'
import { bindWebSocket } from './ws.mjs'

function events(host, token, req, res) {
  const item = host.streams.get(req.headers['live-subscription'])
  if (!item || item.token !== token) return res.writeHead(403).end()
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  res.flushHeaders()
  const stop = item.attach(
    (text) =>
      new Promise((resolve, reject) => {
        res.write('data: ' + text + '\n\n', (error) => (error ? reject(error) : resolve()))
      }),
    () => res.end(),
  )
  res.once('close', stop)
}

async function route(host, authority, req, res) {
  const reject = (status) => {
    // Drain rejected bodies without retaining them. Closing immediately can reset a large POST before its 413 arrives.
    req.resume()
    res.writeHead(status).end()
  }
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!host.listen.includes('http')) return reject(404)
  const { origin, authorization } = req.headers
  if (
    req.headers.host !== authority ||
    (origin !== undefined && origin !== 'http://' + authority) ||
    !authorization?.startsWith('Bearer ')
  )
    return reject(403)
  const token = authorization.slice(7)
  if (!host.authorize(token)) return reject(403)
  if (req.url === '/api/live/events' && req.method === 'GET') return events(host, token, req, res)
  if (req.url !== '/api/live') return reject(404)
  if (req.method !== 'POST') return reject(405)
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'])) return reject(415)
  if (Number(req.headers['content-length']) > limit) return reject(413)
  const chunks = []
  let size = 0
  for await (const bytes of req.iterator({ destroyOnReturn: false })) {
    if ((size += bytes.length) > limit) return reject(413)
    chunks.push(bytes)
  }
  const mark = host.frame?.('http', req.socket)
  if (!host.authorize(token)) return reject(403)
  const peer = openPeer(host, 'http', token, () => {
    if (!res.writableEnded) res.destroy()
  })
  res.once('close', () => {
    if (!res.writableFinished) peer.close()
  })
  try {
    await peer.receive(
      decode(Buffer.concat(chunks, size)),
      (text) => {
        if (text === undefined) res.writeHead(204).end()
        else res.writeHead(200, { 'Content-Type': 'application/json' }).end(text)
      },
      mark,
    )
  } catch (error) {
    peer.close()
    throw error
  }
}

export async function bindHTTP(host) {
  const server = createServer(
    (req, res) =>
      void route(host, authority, req, res).catch((error) => {
        host.report('http', error.code ?? 'live.transportUnavailable')
        if (!res.headersSent) res.writeHead(400)
        res.end()
      }),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const authority = '127.0.0.1:' + port
  const closeWS = host.listen.includes('ws') && bindWebSocket(host, server, authority)
  return {
    port,
    async close() {
      if (closeWS) closeWS()
      const closed = new Promise((resolve) => server.close(resolve))
      server.closeAllConnections()
      await closed
    },
  }
}
