import { randomBytes } from 'node:crypto'
import { lstat, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bindHTTP } from './http.mjs'
import { bindUnix } from './unix.mjs'
import { bindLines } from './stdio.mjs'
import { timeout, transports, unavailable, validate } from './descriptor.mjs'
export { connectLive, readLive } from './client.mjs'

/** Bind explicitly selected local adapters to one owner-independent RPC dispatcher. */
export async function bindLive({
  listen,
  session,
  token,
  dispatch,
  observeFrame,
  authorize,
  stdin = process.stdin,
  stdout = process.stdout,
  origins = [],
  defaultTransport,
  report = (kind, code) => process.stderr.write('Live ' + kind + ' ' + code + '\n'),
  onDisconnect = () => {},
}) {
  if (
    !Array.isArray(listen) ||
    !listen.length ||
    listen.length !== new Set(listen).size ||
    listen.some((kind) => !transports.includes(kind))
  )
    throw unavailable('live.transportUnsupported')
  if (!authorize(token)) throw unavailable('live.unauthorized')
  const tickets = new Map()
  const revoked = new Set()
  const releases = []
  const files = new Map()
  const connections = new WeakMap()
  let connection = 0
  let closed = false
  const host = {
    session,
    token,
    listen,
    dispatch,
    // The observer sees only a local connection number, never a socket or credential.
    frame:
      observeFrame &&
      ((kind, source) => {
        if (!connections.has(source)) connections.set(source, ++connection)
        try {
          return observeFrame(kind, connections.get(source))
        } catch {
          return undefined
        }
      }),
    report,
    onDisconnect,
    peers: new Set(),
    channels: new Set(),
    streams: new Map(),
    origins: new Set(origins),
    authorize(value) {
      return !closed && !revoked.has(value) && authorize(value)
    },
    redeem(id, origin) {
      const item = tickets.get(id)
      if (item?.origin !== origin) return
      tickets.delete(id)
      clearTimeout(item.timer)
      return item.token
    },
  }
  const directory = await mkdtemp('.everlight-live-')
  const file = join(directory, 'session.json')
  const endpoints = {}
  const config = {
    kind: 'everlight.live',
    version: 1,
    session,
    token,
    defaultTransport: defaultTransport ?? (listen.includes('http') ? 'http' : listen[0]),
    endpoints,
  }

  let closing
  function close() {
    return (closing ??= shutdown())
  }
  async function shutdown() {
    closed = true
    for (const { timer, token } of tickets.values()) {
      clearTimeout(timer)
      onDisconnect(token)
    }
    tickets.clear()
    for (const stop of host.channels) stop()
    for (const peer of host.peers) peer.close()
    const results = await Promise.allSettled(releases.map((release) => release()))
    for (const [path, owner] of files) {
      const current = await lstat(path).catch(() => undefined)
      if (current?.dev === owner.dev && current.ino === owner.ino) await unlink(path)
    }
    await rmdir(directory).catch((error) => {
      if (!['ENOENT', 'EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error
    })
    files.clear()
    revoked.clear()
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }

  async function descriptor(value, path = join(directory, randomBytes(8).toString('hex') + '.json')) {
    if (!host.authorize(value)) throw unavailable('live.unauthorized')
    const grant = { ...config, token: value }
    // The existing pipe belongs to the original launcher. A second grant cannot rebind that pipe.
    if (value !== token && endpoints.stdio) {
      const { stdio, ...other } = endpoints
      if (!Object.keys(other).length) throw unavailable('live.transportUnsupported')
      grant.endpoints = other
      if (grant.defaultTransport === 'stdio') grant.defaultTransport = Object.keys(other)[0]
    }
    await writeFile(path, JSON.stringify(validate(grant)), { flag: 'wx', mode: 0o600 })
    files.set(path, await lstat(path))
    return path
  }

  try {
    if (listen.includes('http') || listen.includes('ws')) {
      const http = await bindHTTP(host)
      releases.push(http.close)
      for (const name of ['http', 'ws']) if (listen.includes(name)) endpoints[name] = http.port
    }
    if (listen.includes('unix')) {
      const unix = await bindUnix(host, directory)
      releases.push(unix.close)
      endpoints.unix = unix.name
    }
    if (listen.includes('stdio')) {
      const done = bindLines(host, 'stdio', stdin, stdout)
      releases.push(() => done)
      endpoints.stdio = true
    }
    Object.freeze(endpoints)
    Object.freeze(config)
    await descriptor(token, file)
  } catch (error) {
    await close()
    throw error
  }

  return {
    file,
    config,
    close,
    inspect: () => ({
      peers: host.peers.size,
      channels: host.channels.size,
      streams: host.streams.size,
      tickets: tickets.size,
      descriptors: files.size,
    }),
    descriptor: (value) => descriptor(value),
    issueTicket(value, origin) {
      if (!host.origins.has(origin) || !host.authorize(value)) throw unavailable('live.unauthorized')
      const id = randomBytes(32).toString('hex')
      const timer = setTimeout(() => {
        if (tickets.delete(id)) onDisconnect(value)
      }, timeout).unref()
      tickets.set(id, { token: value, origin, timer })
      return id
    },
    revoke(value) {
      revoked.add(value)
      for (const peer of host.peers) if (peer.token === value) peer.close()
    },
  }
}
