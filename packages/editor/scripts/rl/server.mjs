import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve, extname } from 'node:path'
import { WebSocketServer } from 'ws'
import { registry, fail } from './runs.mjs'

const dist = fileURLToPath(new URL('../../dist/', import.meta.url))
const secret = () => randomBytes(24).toString('base64url')
const MiB = 1024 * 1024
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}
const features = ['history', 'liveSummary', 'trainerMetrics', 'samples', 'compare', 'replay']
const size = (value) => Buffer.byteLength(JSON.stringify(value))
export function page(values, offset = 0, limit = 32) {
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 128 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > values.length
  )
    fail(400, 'range')
  const items = []
  let bytes = 128
  for (const v of values.slice(offset, offset + limit)) {
    bytes += size(v) + 1
    if (bytes > MiB) {
      if (!items.length) fail(413, 'item')
      break
    }
    items.push(v)
  }
  const end = offset + items.length
  return { items, next: end === values.length ? null : end, total: values.length }
}
async function input(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) fail(400, 'format')
  let n = 0
  const chunks = []
  for await (const c of req) {
    n += c.length
    if (n > 8192) fail(413, 'body')
    chunks.push(c)
  }
  try {
    return JSON.parse(Buffer.concat(chunks))
  } catch {
    fail(400, 'json')
  }
}
export async function serve({ base, attach = [], port = 0, timingOnly = false, policy, presets }) {
  const histories = new WeakMap()
  let advisor
  let address,
    origin,
    code = secret(),
    dirty = true,
    seq = 0
  const instance = randomUUID(),
    sessions = new Map(),
    cookie = 'rl_' + instance
  const stats = { sentBytes: 0, receivedBytes: 0, peakBytes: 0, coalesced: 0, peakPending: 0, frames: 0 }
  const runs = registry({
    base,
    changed() {
      dirty = true
    },
    timingOnly,
    presets,
  })
  try {
    for (const folder of attach) await runs.attach(folder)
    if (policy) advisor = await runs.advisor(policy)
  } catch (error) {
    await runs.close()
    throw error
  }
  const ws = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false })
  function auth(req) {
    const token = (req.headers.cookie ?? '')
      .split(/; */)
      .find((s) => s.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    const session = sessions.get(token)
    return session && session.until > Date.now() ? session : undefined
  }
  function check(req) {
    if (
      req.headers.host !== address ||
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    )
      fail(403, 'origin')
  }
  let readers = 0
  async function handle(req, res) {
    check(req)
    stats.receivedBytes += Number(req.headers['content-length'] ?? 0)
    const url = new URL(req.url, origin),
      path = url.pathname,
      q = url.searchParams
    const send = (value, status = 200) => {
      const body = JSON.stringify(value),
        n = Buffer.byteLength(body)
      if (n > MiB) fail(413, 'response')
      stats.sentBytes += n
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Content-Length': n,
        'Cache-Control': 'no-store',
      })
      res.end(body)
    }
    if (!path.startsWith('/rl/v1/')) {
      if (req.method !== 'GET' || !/^\/(?:index\.html|mark\.svg|assets\/[a-zA-Z0-9._-]+)?$/.test(path))
        fail(404, 'missing')
      const file = join(dist, path === '/' ? 'index.html' : path)
      if (!(await stat(file).catch(() => null))?.isFile()) fail(404, 'build editor first')
      res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
      res.setHeader('X-Frame-Options', 'DENY')
      createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res)
      return
    }
    let s = auth(req)
    if (req.method === 'GET' && path === '/rl/v1/session') {
      if (!s) {
        for (const [key, v] of sessions) if (v.until < Date.now()) sessions.delete(key)
        if (sessions.size >= 64) fail(429, 'capacity')
        const token = secret()
        s = { csrf: secret(), owner: false, until: Date.now() + 8 * 3600000 }
        sessions.set(token, s)
        res.setHeader('Set-Cookie', cookie + '=' + token + '; Path=/rl/v1; HttpOnly; SameSite=Strict')
      }
      return send({
        csrf: s.csrf,
        owner: s.owner,
        instance,
        major: 1,
        minor: 0,
        features,
        presets: runs.presets,
      })
    }
    if (!s) fail(403, 'session')
    if (req.method === 'POST') {
      if (req.headers.origin !== origin || req.headers['x-rl-csrf'] !== s.csrf) fail(403, 'csrf')
      const body = await input(req)
      if (path === '/rl/v1/advice') {
        if (!advisor) fail(404, 'disabled')
        return send(await advisor.ask(runs.runs, body, res))
      }
      if (path === '/rl/v1/claim') {
        if (!code || body?.code !== code) fail(403, 'code')
        code = undefined
        s.owner = true
        dirty = true
        return send({ owner: true })
      }
      if (path !== '/rl/v1/commands' || !s.owner) fail(403, 'forbidden')
      const receipt = runs.command(body)
      return send(receipt, receipt.status === 'accepted' ? 202 : 200)
    }
    if (req.method !== 'GET') fail(405, 'method')
    if (path === '/rl/v1/runs') return send({ runs: runs.publicRuns(s.owner), revision: runs.revision })
    const [, kind, id, action] =
      path.match(
        /^\/rl\/v1\/(runs|commands)\/([\w-]+)(?:\/(report|rows|detail|events|training|frame))?$/,
      ) ?? []
    if (kind === 'commands' && s.owner && !action) return send(runs.lookup(id))
    if (kind !== 'runs' || !runs.runs.has(id)) fail(404, 'run')
    const run = runs.runs.get(id)
    if (!action) return send(runs.publicRuns(s.owner).find((x) => x.id === id))
    if (q.get('attempt') !== run.attemptId) fail(409, 'attempt')
    if (readers >= 16) fail(429, 'busy')
    readers++
    res.once('close', () => readers--)
    // During an in-flight battle the world can produce frames before its first
    // transition has committed. It has its own cursor, independent of report versions.
    if (action === 'frame') {
      const frames = run.frames
      const slots = frames?.view.slots ?? (run.phase === 'checking' && run.retiredSlots)
      if (!slots) fail(404, 'view')
      const slot = q.get('slot')
      const after = Number(q.get('after'))
      if (
        q.size !== 3 ||
        !/^[0-9]+$/.test(q.get('after')) ||
        !Number.isSafeInteger(after) ||
        !slots.includes(slot)
      )
        fail(400, 'frame range')
      const frame = await frames?.read(slot, after)
      if (runs.runs.get(id) !== run || run.attemptId !== q.get('attempt')) fail(410, 'retired')
      // A last poll can race with the checking summary, even after opening
      // the old file. A normal empty poll never paints a retired frame.
      return send({
        instance,
        runId: id,
        attemptId: run.attemptId,
        slot,
        frame: run.frames === frames ? frame : undefined,
      })
    }
    const version = Number(q.get('version')),
      report = run.reports.get(version)
    if (!report) fail(version > run.version ? 409 : 410, 'version')
    const { rows, trainer, training, ...info } = report
    if (training && (action === 'report' || action === 'training')) {
      // Even a single observation can exceed the response limit. Slice the validated
      // snapshot in UTF-16 units, allowing up to six bytes of JSON escaping per unit.
      let text = histories.get(report)
      if (!text) {
        text = JSON.stringify({ fields: info.fields, training })
        histories.set(report, text)
      }
      if (action === 'report') {
        delete info.fields
        return send({ ...info, version, generation: run.generation, trainingLength: text.length })
      }
      const offset = Number(q.get('offset') ?? 0)
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= text.length) fail(400, 'range')
      return send({ version, offset, chunk: text.slice(offset, offset + 128 * 1024) })
    }
    if (action === 'training') fail(404, 'training')
    if (action === 'report')
      return send({ ...info, version, generation: run.generation, policy: advisor?.describe(report) })
    if (action === 'detail') {
      const row = rows.find((r) => r.key === q.get('key'))
      if (!row) fail(404, 'key')
      return send({ version, row })
    }
    return send({
      version,
      ...page(
        action === 'rows'
          ? q.get('summary') === '1'
            ? rows.map(({ event, before, ...key }) => ({
                ...key,
                event: {
                  seed: event.seed,
                  action: event.action,
                  point: {
                    reward: event.point.reward,
                    reason: event.point.reason,
                    ticks: event.point.ticks,
                  },
                },
              }))
            : rows
          : trainer,
        Number(q.get('offset') ?? 0),
        Number(q.get('limit') ?? 32),
      ),
    })
  }
  const http = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    handle(req, res).catch((err) => {
      if (res.headersSent) return res.destroy()
      const error = JSON.stringify({ error: err.status ? err.message : 'request' })
      res.writeHead(err.status ?? 500, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(error),
      })
      res.end(error)
    })
  })
  http.on('upgrade', (req, socket, head) => {
    try {
      check(req)
      const session = auth(req)
      if (
        !session ||
        req.url !== '/rl/v1/summary' ||
        req.headers.origin !== origin ||
        ws.clients.size >= 8
      )
        throw Error()
      ws.handleUpgrade(req, socket, head, (client) => {
        client.epoch = randomUUID()
        client.s = session
        client.since = Date.now()
        client.on('error', () => client.terminate())
        client.on('message', (data) => {
          try {
            stats.receivedBytes += data.length
            const m = JSON.parse(data)
            if (
              m.type === 'subscribe' &&
              !client.subscribed &&
              m.major === 1 &&
              m.minMinor === 0 &&
              m.maxMinor >= 0 &&
              Array.isArray(m.required) &&
              m.required.every((k) => features.includes(k))
            ) {
              client.subscribed = true
              client.pending = { seq, skipped: 0 }
            } else if (m.type === 'ack' && m.epoch === client.epoch && m.seq === client.inflight)
              client.inflight = undefined
            else client.close(1008, 'protocol')
          } catch {
            client.close(1008, 'format')
          }
        })
      })
    } catch {
      socket.destroy()
    }
  })
  const timer = setInterval(() => {
    const now = Date.now(),
      publish = dirty
    if (publish) {
      seq++
      dirty = false
    }
    for (const c of ws.clients) {
      if (
        c.s.until <= now ||
        c.bufferedAmount > 65536 ||
        ((!c.subscribed || c.inflight !== undefined) && now - c.since > 5000)
      ) {
        c.terminate()
        continue
      }
      if (!c.subscribed || c.readyState !== 1) continue
      if (publish) {
        const skipped = c.pending && c.pending.seq > 0 ? c.pending.skipped + 1 : 0
        if (skipped) stats.coalesced++
        c.pending = { seq, skipped }
        stats.peakPending = 1
      }
      if (!c.pending || c.inflight !== undefined || now - c.since < 100) continue
      const data = JSON.stringify({
        ...c.pending,
        epoch: c.epoch,
        instance,
        revision: runs.revision,
        owner: c.s.owner,
        runs: runs.publicRuns(c.s.owner),
      })
      const bytes = Buffer.byteLength(data)
      if (bytes > 32768) {
        c.close(1009, 'scope')
        continue
      }
      c.inflight = c.pending.seq
      c.pending = undefined
      c.since = now
      stats.frames++
      stats.sentBytes += bytes
      stats.peakBytes = Math.max(stats.peakBytes, bytes)
      c.send(data)
    }
  }, 100)
  await new Promise((ok, bad) => http.once('error', bad).listen(port, '127.0.0.1', ok))
  address = '127.0.0.1:' + http.address().port
  origin = 'http://' + address
  return {
    origin,
    code,
    runs,
    stats,
    async close() {
      if (runs.busy) throw Error('실행이 끝난 뒤 관리자를 종료하세요.')
      advisor?.close()
      clearInterval(timer)
      for (const c of ws.clients) c.terminate()
      ws.close()
      http.closeAllConnections()
      await Promise.all([new Promise((ok) => http.close(ok)), runs.close()])
    },
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const base = resolve(
    fileURLToPath(new URL('../../../../artifacts/rl-editor-03/local/', import.meta.url)),
  )
  const {
    EVERLIGHT_RL_POLICY: policy,
    EVERLIGHT_RL_BUNDLE: bundle,
    EVERLIGHT_RL_SPEC: spec,
  } = process.env
  const service = await serve({
    base,
    attach: process.argv.slice(2).map((p) => resolve(p)),
    policy: policy || bundle || spec ? { policy, bundle, spec } : undefined,
  })
  console.log('Everlight Editor', service.origin + '/')
  console.log('소유자 일회용 연결 코드', service.code)
  console.log('Electron', 'EVERLIGHT_RL_PORT=' + new URL(service.origin).port + ' electron . --editor')
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () =>
      service.close().then(
        () => process.exit(0),
        (err) => console.error(err.message),
      ),
    )
}
