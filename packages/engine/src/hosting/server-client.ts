import { z } from 'zod'
import type { EventValue, Ref } from '../composition/schema.js'
import { keyOf } from '../composition/plan.js'
import { freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { errorCode, err, issue, ok, type Result } from '../result.js'
import { replica } from '../network/client.js'
import { packetSchema } from '../network/schema.js'
import { readCommand, type CommandLookup, type CommandReply, type CommandRequest } from './commands.js'
import type { PlayIdentity } from './server-room.js'
import type { SpectatorCursor, SpectatorFrame } from './spectator.js'

const positive = z.int().positive()
const address = { roomId: id, ownerTerm: positive, generation: positive }
const scope = z.strictObject({ ...address, session: id, participantId: id })
const point = { steps: z.int().nonnegative(), positionUs: z.int().nonnegative() }
const frameSchema = z.strictObject({
  point: z.strictObject({ ...address, ...point }),
  state: z.enum(['live', 'halted']),
  packet: packetSchema,
})
const welcome = z.strictObject({
  connection: z.uuid(),
  role: z.enum(['player', 'spectator']),
  peer: id,
  seat: id,
  frame: frameSchema,
  identity: z.strictObject({ scope, epoch: positive }).optional(),
})
const meta = {
  version: z.literal(2),
  scope,
  epoch: positive,
  sequence: positive,
  requestEpoch: positive,
}
const final = { ...meta, kind: z.literal('final'), step: positive, point: z.strictObject(point) }
const response = z.union([
  z.strictObject({ ...meta, kind: z.enum(['notAccepted', 'unknown', 'expired']) }),
  z.strictObject({ ...meta, kind: z.literal('accepted'), step: positive }),
  z.strictObject({ ...final, status: z.literal('cancelled'), code: z.literal('hosting.cancelled') }),
  z.strictObject({ ...final, status: z.literal('applied'), inputUs: z.int().nonnegative() }),
  z.strictObject({
    ...final,
    status: z.literal('rejected'),
    code: errorCode,
    inputUs: z.int().nonnegative(),
  }),
])
const failure = z.strictObject({ ok: z.literal(false), code: errorCode })
const invalid = () => err(issue('network.response'))
const stale = () => err(issue('hosting.stale', { kind: 'rejection' }))
type Welcome = z.infer<typeof welcome>

export type PlayPrediction = Readonly<{ field: Ref; value: number }>
export interface PlayClient {
  readonly identity: PlayIdentity | undefined
  readonly frame: SpectatorFrame | undefined
  /** Establish a new lease and install a complete snapshot, forgetting the previous role. */
  connect(): Promise<Result<SpectatorFrame>>
  /** Build one detached original. Preserve it to query a lost reply after a reconnect. */
  command(sequence: number, id: string, value?: EventValue): CommandRequest
  /** Submit once without automatic retries. Predictions affect only already visible fields. */
  exchange(request: CommandRequest, prediction?: PlayPrediction): Promise<Result<CommandReply>>
  /** Query a previously submitted immutable original using the current connection. */
  lookup(request: CommandRequest): Promise<Result<CommandReply>>
  /** Poll with the applied cursor. Passing null requests a complete snapshot. */
  poll(after?: SpectatorCursor | null): Promise<Result<SpectatorFrame>>
  /** Read a permitted projection including outstanding local predictions. */
  read(field: Ref): number | undefined
  /** Clear local state immediately and ask the server to release this connection. */
  leave(): Promise<Result<void>>
}

/** Connect a single player or spectator to a v2 server. A transport error leaves command completion unknown. */
export function playClient(
  url: string,
  credential: string,
  transport: typeof fetch = fetch,
): PlayClient {
  let session: Welcome | undefined
  let view: ReturnType<typeof replica> | undefined
  let frame: SpectatorFrame | undefined
  let generation = 0,
    finalized = 0
  const predictions = new Map<number, { field: string; value: number; step: number; sampled: boolean }>()
  function reconcile() {
    if (!frame) return
    // The ledger finalizes a contiguous prefix per participant. A later verdict
    // covers earlier admissions, but each still needs its own step to be visible.
    const { packet, point } = frame
    for (const [seq, p] of predictions) {
      if (point.steps < p.step) continue
      // An omitted delta field may be rate-limited. Only a new sample or a
      // complete replacement of the authorized view settles that field.
      p.sampled ||=
        packet.kind === 'snapshot' ||
        packet.fields.some((f) => f.field === p.field && f.tick === packet.tick)
      if (seq <= finalized && p.sampled) predictions.delete(seq)
    }
  }
  function clear() {
    generation++
    finalized = 0
    view?.disconnect()
    view = undefined
    session = undefined
    frame = undefined
    predictions.clear()
  }
  async function send<T>(body: object, schema: z.ZodType<T>): Promise<Result<T>> {
    const gen = generation
    try {
      const res = await transport(url, {
        method: 'POST',
        redirect: 'error',
        headers: { authorization: 'Bearer ' + credential, 'content-type': 'application/json' },
        body: JSON.stringify({ version: 2, ...body }),
      })
      const data: unknown = await res.json()
      if (gen !== generation) return stale()
      if (!res.ok) return invalid()
      const fail = failure.safeParse(data)
      if (fail.success) {
        if (['hosting.stale', 'hosting.authority', 'hosting.closed'].includes(fail.data.code)) clear()
        return err(issue(fail.data.code, { kind: 'rejection' }))
      }
      const result = z.strictObject({ ok: z.literal(true), value: schema }).safeParse(data)
      return result.success ? ok(freeze(result.data.value)) : invalid()
    } catch {
      return gen === generation ? err(issue('network.transport', { phase: 'effect' })) : stale()
    }
  }
  function accept(next: SpectatorFrame) {
    if (!session || !view) return stale()
    const { point, packet } = next,
      first = session.frame
    if (
      packet.peer !== session.peer ||
      packet.tick !== point.positionUs ||
      packet.session !== first.packet.session ||
      packet.epoch !== first.packet.epoch ||
      point.roomId !== first.point.roomId ||
      point.ownerTerm !== first.point.ownerTerm ||
      point.generation !== first.point.generation ||
      (frame && point.steps < frame.point.steps) ||
      packet.processed !== 0 ||
      (packet.kind === 'snapshot' &&
        (packet.actions || packet.fields.some((f) => f.writable || f.tick !== packet.tick)))
    )
      return invalid()
    const applied = view.accept(packet)
    if (!applied.ok || !applied.value.applied) return invalid()
    frame = next
    reconcile()
    return ok(next)
  }
  async function connect() {
    clear()
    const gen = generation
    const r = await send({ kind: 'connect' }, welcome)
    if (!r.ok) return r
    if (gen !== generation) return stale()
    const {
      role,
      identity,
      frame: { packet, point },
    } = r.value
    if (
      (role === 'player') !== !!identity ||
      packet.kind !== 'snapshot' ||
      (identity &&
        (point.roomId !== identity.scope.roomId ||
          point.ownerTerm !== identity.scope.ownerTerm ||
          point.generation !== identity.scope.generation))
    )
      return invalid()
    session = r.value
    view = replica(session.peer)
    const next = accept(session.frame)
    if (!next.ok) clear()
    return next
  }
  function command(sequence: number, id: string, value?: EventValue) {
    const parsed = readCommand({
      ...session?.identity,
      kind: 'submit',
      version: 2,
      id,
      sequence,
      ...(value === undefined ? {} : { value }),
    })
    if (parsed.kind !== 'submit') throw new Error('hosting.invalid')
    return parsed
  }
  async function exchange(
    message: CommandRequest | CommandLookup,
    prediction?: PlayPrediction,
  ): Promise<Result<CommandReply>> {
    const active = session
    if (!active?.identity) return stale()
    const original = message.kind === 'lookup' ? message.request : message
    const { sequence, epoch } = original
    const field = prediction && keyOf(prediction.field)
    if (prediction && (!Number.isFinite(prediction.value) || view?.read(prediction.field) === undefined))
      return err(issue('network.prediction', { kind: 'rejection' }))
    const r = await send({ kind: 'exchange', connection: active.connection, message }, response)
    if (!r.ok) return r
    if (session !== active) return stale()
    const reply = r.value
    if (
      !sameData(reply.scope, active.identity.scope) ||
      reply.epoch !== active.identity.epoch ||
      reply.requestEpoch !== epoch ||
      reply.sequence !== sequence ||
      (reply.kind === 'final' && reply.step !== reply.point.steps)
    )
      return invalid()
    if (
      reply.kind === 'accepted' &&
      sequence > finalized &&
      field &&
      prediction &&
      !predictions.has(sequence)
    )
      predictions.set(sequence, { field, value: prediction.value, step: reply.step, sampled: false })
    if (reply.kind === 'final' || reply.kind === 'expired') {
      // Only finalized entries expire. Never infer the outcome of an expired action.
      finalized = Math.max(finalized, sequence)
      if (reply.kind === 'final' && reply.status !== 'applied') predictions.delete(sequence)
      reconcile()
    }
    return ok(reply)
  }
  async function poll(after?: SpectatorCursor | null): Promise<Result<SpectatorFrame>> {
    const active = session
    if (!active || !frame) return stale()
    const { session: sessionId, epoch, cursor } = frame.packet
    const full = after === null || Array.from(predictions.keys()).some((seq) => seq <= finalized)
    const r = await send(
      {
        kind: 'poll',
        connection: active.connection,
        ...(!full && { after: after ?? { session: sessionId, epoch, cursor } }),
      },
      frameSchema,
    )
    if (!r.ok) return r
    if (session !== active) return stale()
    if (full && r.value.packet.kind !== 'snapshot') return invalid()
    const applied = accept(r.value)
    if (applied.ok && !full && r.value.packet.kind === 'delta') {
      // Refresh once, without resubmitting the input or bypassing the audience policy.
      for (const p of predictions.values())
        if (!p.sampled && p.step <= r.value.point.steps) return poll(null)
    }
    return applied
  }
  async function leave() {
    const active = session
    clear()
    if (!active) return ok(undefined)
    const r = await send({ kind: 'leave', connection: active.connection }, z.literal(true))
    return r.ok ? ok(undefined) : r
  }
  return Object.freeze({
    get identity() {
      return session?.identity
    },
    get frame() {
      return frame
    },
    connect,
    command,
    poll,
    leave,
    exchange: (request: CommandRequest, prediction?: PlayPrediction) => exchange(request, prediction),
    lookup: (request: CommandRequest) =>
      session?.identity
        ? exchange({ version: 2, kind: 'lookup', ...session.identity, request })
        : Promise.resolve(stale()),
    read(field: Ref) {
      const current = view?.read(field)
      if (current === undefined) return
      let value = current,
        last = 0
      const name = keyOf(field)
      for (const [seq, p] of predictions)
        if (seq > last && p.field === name) {
          last = seq
          value = p.value
        }
      return value
    },
  })
}
