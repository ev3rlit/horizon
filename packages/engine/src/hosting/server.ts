/**
 * Serve authorized v2 commands and confirmed projections over loopback HTTP on Node.js.
 * @module
 */
export { serveRoom, type ServerRoom, type PlayIdentity } from './server-room.js'
export { playClient, type PlayClient, type PlayPrediction } from './server-client.js'

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { err, issue, ok, attempt, type Result } from '../result.js'
import { readCommand } from './commands.js'
import type { ServerRoom, PlayIdentity } from './server-room.js'

const createRequest = z.strictObject({ requestId: id, roomId: id, type: id })
const grant = z.strictObject({
  seat: id,
  peer: id,
  role: z.enum(['player', 'spectator']),
  participantId: id.optional(),
  onLeave: z
    .union([
      z.enum(['retain', 'release']),
      z.strictObject({ graceMs: z.int().nonnegative().max(2147483647), bot: id.optional() }),
    ])
    .default('retain'),
})
const cursor = z.strictObject({ session: id, epoch: z.int().positive(), cursor: z.int().positive() })
const version = z.literal(2)
const connection = z.uuid()
const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ version, kind: z.literal('connect') }),
  z.strictObject({ version, connection, kind: z.literal('poll'), after: cursor.optional() }),
  z.strictObject({ version, connection, kind: z.literal('exchange'), message: z.unknown() }),
  z.strictObject({ version, connection, kind: z.literal('leave') }),
])
type Grant = z.output<typeof grant>
type Allocation = z.infer<typeof createRequest>
type Factory = (roomId: string) => Result<ServerRoom> | Promise<Result<ServerRoom>>
type Seat = {
  grant: Grant
  token: string
  identity?: PlayIdentity
  connection?: string
  joining?: Promise<Result<unknown>>
  timer?: ReturnType<typeof setTimeout>
}
type Entry = { roomId: string; owner: ServerRoom; seats: Map<string, Seat>; changing: Set<string> }

export type PlayServerOptions = {
  /** Trusted factories own the clock, persistence and any external subscriptions. */
  types: Readonly<Record<string, Factory>>
  port?: number
  maxRequestBytes?: number
  /** Receive a new, seat-scoped credential after the declared reconnection grace expires. */
  onBot?: (roomId: string, seat: string, peer: string, credential: string) => void
}
export interface PlayServer {
  readonly url: string
  /** Allocate once per request ID. Reusing the ID with different contents fails. */
  create(request: Allocation): Promise<Result<Allocation>>
  /** Issue a local bearer credential for one room seat. Reassignment withdraws previous rights first. */
  assign(roomId: string, access: z.input<typeof grant>): Promise<Result<string>>
  /** Withdraw an occupant and invalidate every outstanding response from that assignment. */
  revoke(roomId: string, seat: string): Promise<Result<void>>
  /** Observe liveness and admission separately, without revealing credentials or game state. */
  inspect(): Readonly<{
    alive: boolean
    ready: boolean
    rooms: number
    grants: number
    connections: number
    pending: number
    timers: number
  }>
  /** Stop accepting work and release all rooms. A deadline failure does not assert a successful save. */
  shutdown(timeoutMs?: number): Promise<Result<void>>
}
const reject = (code: string) => err(issue(code, { kind: 'rejection' }))
const unavailable = () => reject('hosting.unavailable')
const stale = () => reject('hosting.stale')
const authority = () => reject('hosting.authority')
const closed = () => reject('hosting.closed')
// The internal Result can contain causes and paths. Only protocol rejection codes cross the socket.
const visible = new Set([
  'hosting.closed',
  'hosting.authority',
  'hosting.stale',
  'hosting.conflict',
  'hosting.unsupported',
  'hosting.driver',
  'hosting.lateInput',
  'hosting.capacity',
  'hosting.halted',
  'hosting.paused',
  'hosting.busy',
  'hosting.expired',
  'hosting.baseline',
  'hosting.order',
  'hosting.invalid',
  'network.authority',
  'network.argument',
  'network.order',
  'network.conflict',
  'network.expired',
  'schema.invalid',
])
function send(res: ServerResponse, r: Result<unknown>) {
  if (res.destroyed || res.writableEnded) return
  const reply = r.ok
    ? r
    : { ok: false, code: visible.has(r.error.code) ? r.error.code : 'hosting.unavailable' }
  const text = JSON.stringify(reply)
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(text)
}

async function body(req: IncomingMessage, limit: number) {
  const parts: Buffer[] = []
  let bytes = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    bytes += part.length
    if (bytes > limit) {
      req.resume()
      return reject('hosting.capacity')
    }
    parts.push(part)
  }
  return attempt(
    () => {
      const raw: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'))
      checkTree(raw)
      return raw
    },
    'validation',
    'schema.invalid',
  )
}

/** Listen only on loopback. Allocation, identity and time controls stay on the trusted server object. */
export async function startPlayServer(options: PlayServerOptions): Promise<Result<PlayServer>> {
  const limit = options.maxRequestBytes ?? 65536
  const port = options.port ?? 0
  if (!Number.isSafeInteger(limit) || limit <= 0 || !Number.isInteger(port) || port < 0 || port > 65535)
    return reject('hosting.invalid')
  const types = new Map(Object.entries(options.types))
  if (
    !types.size ||
    [...types].some(([name, open]) => !id.safeParse(name).success || typeof open !== 'function')
  )
    return reject('hosting.invalid')
  const rooms = new Map<string, Entry>()
  const allocations = new Map<string, { request: Allocation; result: Promise<Result<Allocation>> }>()
  const claimed = new Set<string>()
  const tickets = new Map<string, { room: Entry; seat: Seat }>()
  const pending = new Set<Promise<unknown>>()
  let alive = true,
    ready = true
  function track<T>(task: Promise<T>) {
    pending.add(task)
    task.then(
      () => pending.delete(task),
      () => pending.delete(task),
    )
    return task
  }
  async function create(input: Allocation): Promise<Result<Allocation>> {
    if (!ready) return closed()
    const parsed = createRequest.safeParse(input)
    if (!parsed.success) return reject('hosting.invalid')
    const request = freeze(parsed.data)
    const { requestId, roomId, type } = request
    const prior = allocations.get(requestId)
    if (prior) return sameData(prior.request, request) ? prior.result : reject('hosting.conflict')
    const open = types.get(type)
    if (!open) return reject('hosting.unsupported')
    if (claimed.has(roomId)) return reject('hosting.conflict')
    claimed.add(roomId)
    // Register even before a factory executes synchronously and calls back into its supervisor.
    const result = track(
      Promise.resolve().then(async () => {
        try {
          const r = await open(roomId)
          if (!r.ok) return r
          if (!ready) {
            await r.value.close()
            return closed()
          }
          rooms.set(roomId, { roomId, owner: r.value, seats: new Map(), changing: new Set() })
          return ok(request)
        } catch {
          return unavailable()
        } finally {
          if (!rooms.has(roomId)) {
            claimed.delete(roomId)
            allocations.delete(requestId)
          }
        }
      }),
    )
    allocations.set(requestId, { request, result })
    return result
  }
  function cancelExpiry(seat: Seat) {
    clearTimeout(seat.timer)
    seat.timer = undefined
  }
  function remove(room: Entry, seat: Seat) {
    cancelExpiry(seat)
    tickets.delete(seat.token)
    room.seats.delete(seat.grant.seat)
    seat.connection = undefined
  }
  async function replace(room: Entry, key: string, next?: Grant): Promise<Result<string>> {
    if (room.changing.has(key)) return reject('hosting.busy')
    room.changing.add(key)
    try {
      const prior = room.seats.get(key)
      if (prior) {
        remove(room, prior)
        await prior.joining
        const retired = await room.owner.revoke(key)
        if (!retired.ok) return retired
      }
      if (!ready) return closed()
      if (!next) return ok('')
      const seat: Seat = { grant: next, token: randomUUID() }
      room.seats.set(key, seat)
      tickets.set(seat.token, { room, seat })
      return ok(seat.token)
    } catch {
      return unavailable()
    } finally {
      room.changing.delete(key)
    }
  }
  async function assign(roomId: string, access: z.input<typeof grant>) {
    if (!ready) return closed()
    const room = rooms.get(roomId)
    const parsed = grant.safeParse(access)
    if (
      !room ||
      !parsed.success ||
      (parsed.data.role === 'spectator' && parsed.data.participantId !== undefined)
    )
      return authority()
    const policy = parsed.data.onLeave
    if (typeof policy === 'object' && policy.bot && (!options.onBot || parsed.data.role !== 'player'))
      return reject('hosting.unsupported')
    return track(replace(room, parsed.data.seat, parsed.data))
  }
  async function revoke(roomId: string, key: string) {
    if (!ready) return closed()
    const room = rooms.get(roomId)
    if (!room) return authority()
    const r = await track(replace(room, key))
    return r.ok ? ok(undefined) : r
  }
  function valid(room: Entry, seat: Seat) {
    return ready && room.seats.get(seat.grant.seat) === seat
  }
  function expire(room: Entry, seat: Seat) {
    const { seat: key, onLeave } = seat.grant
    if (typeof onLeave !== 'object' || !valid(room, seat) || seat.connection !== undefined) return
    const { bot, graceMs } = onLeave
    seat.timer = setTimeout(() => {
      seat.timer = undefined
      if (!valid(room, seat) || seat.connection || seat.joining) return
      const access: Grant | undefined = bot
        ? { role: 'player', seat: key, peer: bot, onLeave: 'release' }
        : undefined
      track(
        replace(room, key, access).then(async (r) => {
          if (!r.ok || !bot || !ready || !tickets.has(r.value)) return
          try {
            await options.onBot!(room.roomId, key, bot, r.value)
          } catch {
            if (tickets.has(r.value)) await replace(room, key)
          }
        }),
      )
    }, graceMs)
  }
  async function connect(room: Entry, seat: Seat): Promise<Result<unknown>> {
    cancelExpiry(seat)
    const { peer, seat: key, role, participantId } = seat.grant
    seat.connection = undefined
    await room.owner.detach?.(key)
    if (!valid(room, seat)) return stale()
    if (role === 'player') {
      const joined = await room.owner.join(
        key,
        peer,
        seat.identity?.scope.participantId ?? participantId,
      )
      if (!joined.ok) return joined
      seat.identity = joined.value
    }
    if (!valid(room, seat)) return stale()
    const frame = await room.owner.poll(key, peer)
    if (!frame.ok) return frame
    if (!valid(room, seat)) return stale()
    seat.connection = randomUUID()
    return ok({
      connection: seat.connection,
      role,
      peer,
      seat: key,
      frame: frame.value,
      identity: seat.identity,
    })
  }
  async function play(req: IncomingMessage, res: ServerResponse) {
    if (
      req.method !== 'POST' ||
      req.url !== '/play/v2' ||
      !req.headers['content-type']?.startsWith('application/json')
    ) {
      res.writeHead(404).end()
      return
    }
    const header = req.headers.authorization
    const ticket = header?.startsWith('Bearer ') ? tickets.get(header.slice(7)) : undefined
    if (!ticket) {
      req.resume()
      return send(res, authority())
    }
    const { room, seat } = ticket
    const { seat: key, peer } = seat.grant
    const data = await body(req, limit)
    if (!data.ok) return send(res, data)
    if (!valid(room, seat)) return send(res, stale())
    const parsed = requestSchema.safeParse(data.value)
    if (!parsed.success) return send(res, reject('hosting.unsupported'))
    const request = parsed.data
    if (seat.joining) return send(res, reject('hosting.busy'))
    if (request.kind === 'connect') {
      const task = (seat.joining = connect(room, seat))
      try {
        const result = await task
        return send(res, valid(room, seat) ? result : stale())
      } finally {
        seat.joining = undefined
        if (!seat.connection) expire(room, seat)
      }
    }
    if (request.connection !== seat.connection) return send(res, stale())
    if (request.kind === 'leave') {
      seat.connection = undefined
      if (seat.grant.onLeave === 'release') {
        const released = await replace(room, key)
        return send(res, released.ok ? ok(true) : released)
      }
      await room.owner.detach?.(key)
      if (!seat.joining) expire(room, seat)
      return send(res, ok(true))
    }
    let result: Result<unknown>
    if (request.kind === 'exchange') {
      if (!seat.identity) return send(res, authority())
      const decoded = attempt(() => readCommand(request.message))
      if (!decoded.ok) return send(res, decoded)
      const message = decoded.value
      if (!sameData(message.scope, seat.identity.scope) || message.epoch !== seat.identity.epoch)
        return send(res, stale())
      result = await room.owner.exchange(key, message)
    } else result = await room.owner.poll(key, peer, request.after)
    // Awaiting storage, a worker or a delayed projection can overlap reassignment.
    return send(res, valid(room, seat) && seat.connection === request.connection ? result : stale())
  }
  const http = createServer((req, res) => {
    if (!ready) return send(res, closed())
    track(play(req, res).catch(() => send(res, unavailable())))
  })
  const started = await new Promise<boolean>((resolve) => {
    const failed = () => resolve(false)
    http.once('error', failed)
    http.listen(port, '127.0.0.1', () => {
      http.off('error', failed)
      resolve(true)
    })
  })
  const address = http.address()
  if (!started || !address || typeof address === 'string') return unavailable()
  function inspect() {
    return Object.freeze({
      alive,
      ready,
      rooms: rooms.size,
      grants: tickets.size,
      connections: [...tickets.values()].filter((t) => t.seat.connection).length,
      pending: pending.size,
      timers: [...tickets.values()].filter((t) => t.seat.timer).length,
    })
  }
  let closing: Promise<Result<void>> | undefined
  function shutdown(timeoutMs = 5000) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2147483647)
      return Promise.resolve(reject('hosting.invalid'))
    if (closing) return closing
    ready = false
    for (const { seat } of tickets.values()) cancelExpiry(seat)
    const stopped = new Promise<void>((resolve) => http.close(() => resolve()))
    const cleanup = async () => {
      await Promise.allSettled([...pending])
      const released = await Promise.allSettled(
        [...rooms.values()].map(async ({ owner }) => owner.close()),
      )
      tickets.clear()
      rooms.clear()
      claimed.clear()
      allocations.clear()
      await stopped
      alive = false
      return released.every((r) => r.status === 'fulfilled' && r.value.ok)
        ? ok(undefined)
        : unavailable()
    }
    closing = new Promise<Result<void>>((resolve) => {
      const timer = setTimeout(() => {
        http.closeAllConnections()
        resolve(reject('hosting.timeout'))
      }, timeoutMs)
      cleanup().then(
        (r) => {
          clearTimeout(timer)
          resolve(r)
        },
        () => {
          clearTimeout(timer)
          resolve(unavailable())
        },
      )
    })
    return closing
  }
  return ok(
    Object.freeze({
      url: 'http://127.0.0.1:' + address.port + '/play/v2',
      create,
      assign,
      revoke,
      inspect,
      shutdown,
    }),
  )
}
