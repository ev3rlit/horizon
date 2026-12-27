// The web host owns no journey or environment client. The only writable endpoint
// accepts public policy inputs, never target addresses, model paths, or game logs.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { manifest } from './spec.ts'
import { space } from './task.ts'

const local = createRequire(new URL('../../../packages/hosting-grpc/package.json', import.meta.url))
const grpc = local('@grpc/grpc-js')
const loader = local('@grpc/proto-loader')
const proto = fileURLToPath(new URL('./python/policy.proto', import.meta.url))
export const Policy = grpc.loadPackageDefinition(loader.loadSync(proto, { defaults: false })).spellimals
  .policy.v1.Recommender
const code = grpc.status
const validKey = /^[a-f0-9]{64}$/
const validPort = (value) => /^\d{1,5}$/.test(value) && Number(value) <= 65535

function loopback(address) {
  if (!address.startsWith('127.0.0.1:') || !validPort(address.slice(10)))
    throw Error('Expected 127.0.0.1:port')
}

const echo = (value, expected) => Object.keys(expected).every((key) => value?.[key] === expected[key])
function inputs(raw) {
  return (
    raw &&
    Object.keys(raw).sort().join() === 'bundleId,mask,observation,requestId,specSha256,task' &&
    typeof raw.requestId === 'string' &&
    /^[a-zA-Z0-9:-]{1,96}$/.test(raw.requestId) &&
    Array.isArray(raw.observation) &&
    raw.observation.length === space.fields.length &&
    raw.observation.every(Number.isFinite) &&
    Array.isArray(raw.mask) &&
    raw.mask.length === space.seats[0].actions.length &&
    raw.mask.every((v) => typeof v === 'boolean') &&
    raw.mask.some(Boolean)
  )
}

export async function connectPolicy({ policy, spec, bundle }) {
  if (!policy && !spec && !bundle) return
  if (!policy || !spec || !bundle) throw Error('Provide --policy, --spec and --bundle together')
  loopback(policy)
  const bundleId = (await readFile(join(bundle, 'bundle.id'), 'utf8')).trim()
  const specSha256 = createHash('sha256')
    .update(await readFile(join(spec, 'spec.json')))
    .digest('hex')
  if (!validKey.test(bundleId) || specSha256 !== manifest().spec_sha256)
    throw Error('Invalid policy manifest')
  const model = { task: space.task, bundleId, specSha256 }
  const client = new Policy(policy, grpc.credentials.createInsecure())
  return { model, client }
}

export async function servePlay(options = {}) {
  const {
    spectator,
    port = 0,
    html = fileURLToPath(new URL('../../../artifacts/spellimals/Spellimals.html', import.meta.url)),
  } = options
  if (!validPort(port)) throw Error('Invalid web port')
  if (spectator) {
    const url = new URL(spectator)
    loopback(url.host)
    if (spectator !== 'http://' + url.host + '/learning/snapshot') throw Error('Invalid spectator URL')
  }
  const game = await readFile(html)
  const policy = await connectPolicy(options)
  const server = createServer(async (req, res) => {
    const deadline = Date.now() + 2000
    res.setHeader('Cache-Control', 'no-store')
    const send = (status, value) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    }
    const fail = (status, reason) => send(status, { error: reason })
    try {
      const authority = '127.0.0.1:' + server.address().port
      if (
        req.headers.host !== authority ||
        (req.headers.origin && req.headers.origin !== 'http://' + authority)
      )
        return fail(403, 'ORIGIN')
      const path = req.url.split('?')[0]
      if (req.method === 'GET' && ['/', '/Spellimals.html'].includes(path)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(game)
        return
      }
      if (req.method === 'GET' && path === '/learning/snapshot' && spectator) {
        const response = await fetch(spectator, { signal: AbortSignal.timeout(2000), redirect: 'error' })
        if (!response.ok) return fail(503, 'UNAVAILABLE')
        return send(200, await response.json())
      }
      if (req.method === 'GET' && path === '/learning/model')
        return policy ? send(200, policy.model) : fail(503, 'UNAVAILABLE')
      if (req.method !== 'POST' || path !== '/learning/recommend') return fail(404, 'NOT_FOUND')
      if (!policy) return fail(503, 'UNAVAILABLE')
      if (req.headers['content-type'] !== 'application/json') return fail(415, 'INVALID_ARGUMENT')
      const chunks = []
      let length = 0
      for await (const chunk of req) {
        length += chunk.length
        if (length > 65536) return fail(413, 'INVALID_ARGUMENT')
        chunks.push(chunk)
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!inputs(input)) return fail(400, 'INVALID_ARGUMENT')
      if (!echo(input, policy.model)) return fail(409, 'FAILED_PRECONDITION')
      const call = policy.client.recommend(input, { deadline }, (error, answer) => {
        if (error) {
          const status =
            {
              [code.INVALID_ARGUMENT]: 400,
              [code.FAILED_PRECONDITION]: 409,
              [code.DEADLINE_EXCEEDED]: 504,
            }[error.code] ?? 503
          return fail(status, code[error.code] ?? 'UNAVAILABLE')
        }
        const identifiers = { ...policy.model, requestId: input.requestId }
        if (
          !echo(answer, identifiers) ||
          !Object.hasOwn(answer, 'action') ||
          input.mask[answer.action] !== true
        )
          return fail(502, 'INVALID_RESPONSE')
        send(200, { ...identifiers, action: answer.action })
      })
      res.on('close', () => {
        if (!res.writableEnded) call.cancel()
      })
    } catch (error) {
      if (error instanceof SyntaxError) return fail(400, 'INVALID_ARGUMENT')
      fail(503, 'UNAVAILABLE')
    }
  })
  server.on('close', () => policy?.client.close())
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(Number(port), '127.0.0.1', resolve),
  )
  const origin = 'http://127.0.0.1:' + server.address().port
  return {
    origin,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      }),
  }
}

export function settings() {
  return parseArgs({
    options: Object.fromEntries(
      ['port', 'bundle', 'policy', 'spectator', 'spec', 'html'].map((name) => [
        name,
        { type: 'string' },
      ]),
    ),
  }).values
}

if (import.meta.main) {
  const host = await servePlay(settings())
  console.log(
    JSON.stringify({ play: host.origin + '/?learning=play', watch: host.origin + '/?learning=watch' }),
  )
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void host.close())
}
