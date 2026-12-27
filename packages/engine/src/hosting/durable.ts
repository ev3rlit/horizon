import { z } from 'zod'
import { id } from '../identifier.js'
import { asIssue, ok, err, type Result } from '../result.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { lastSimulationTick } from '../chrono/ticks.js'
import { deadline } from '../worlds/clock.js'
import type { linkHosting } from './link.js'
import { reserveRoom } from './reservation.js'
import { claim, detached, type StoreOptions } from './claim.js'
import {
  activeDecision,
  decode,
  keys,
  type Archive,
  type Delivery,
  type Participant,
} from './archive.js'
import { deny, take } from './execution-port.js'
import { CommandLedger } from './ledger.js'
import { candidate } from './candidate.js'
import {
  readCommand,
  type CommandRequest,
  type CommandLookup,
  type CommandReply,
  type CommandScope,
} from './commands.js'
import { parse, type JointDecision, type DecisionResult } from './manual.js'
import { audience, type Spectator, type SpectatorCursor, type SpectatorFrame } from './spectator.js'
import { fundingSeconds, sameSample, sampleSchema, stepAfter, type TimeSample } from './time.js'

export type { Delivery } from './archive.js'
type Reply<T> = Promise<Result<T>>
export type DurableOptions = StoreOptions & { seed?: number; nowUs?: () => number; maxOutputs?: number }
type Point = Readonly<{ steps: number; positionUs: number; elapsedUs: number }>
export type DurableStatus = Point &
  Readonly<{
    revision: number
    ownerTerm: number
    generation: number
    halted: boolean
    paused: boolean
    participants: readonly {
      seat: string
      participantId: string
      acceptedThrough: number
      finalizedThrough: number
    }[]
    outbox: readonly Delivery[]
    acknowledged: number
    seq: number
  }>
export interface DurableRoom {
  /** Grant a trusted seat, or renew the same participant's connection after authentication. */
  join(seat: string, peer: string, participantId?: string): Reply<{ scope: CommandScope; epoch: number }>
  /** Persist a reservation before replying. An original from an older term is valid only inside a lookup. */
  exchange(seat: string, input: CommandRequest | CommandLookup): Reply<CommandReply>
  /** Read a confirmed projection for a host-authorized viewer. */
  poll(seat: string, peer: string, after?: SpectatorCursor): Reply<SpectatorFrame>
  /** Drop a live connection without cancelling its reservations. */
  detach(seat: string): void
  /** Retire an occupant and cancel its unconsumed commands at their assigned steps. */
  revoke(seat: string): Reply<void>
  /** Advance a manual command room, saving each completed step separately. */
  step(count?: number): Reply<Point>
  /** Reserve all seats at once, including explicit neutral rows, before spending budget. */
  decide(input: JointDecision, maxSteps?: number): Reply<DecisionResult>
  /** Finish an already stored joint decision without replacing its actions. */
  resume(number: number, maxSteps?: number): Reply<DecisionResult>
  /** Fund this automatic room once. Repeating the last sample only returns the saved receipt. */
  sample(input: TimeSample, maxSteps?: number): Reply<Point & { readonly seq: number }>
  /** Spend unconsumed automatic budget without charging downtime. */
  drain(maxSteps?: number): Reply<Point>
  /** Read the trusted durable boundary, including pending external deliveries. */
  inspect(): Reply<DurableStatus>
  /** Deliver in creation order. A recipient must atomically deduplicate each key with its effect. */
  flush(receive: (delivery: Delivery, ownerTerm: number) => void | Promise<void>): Reply<number>
  /** Release local ownership after previously admitted operations settle. */
  close(): Reply<void>
}
const point = (s: Archive): Point => ({
  steps: s.world.clock.steps,
  elapsedUs: s.world.clock.elapsed,
  positionUs: s.world.simulation.tick,
})
const occupant = (s: Archive, seat: string) => s.participants.find((p) => !p.retired && p.seat === seat)
function retire(s: Archive, seat: string) {
  const p = occupant(s, seat)
  if (p) {
    p.retired = true
    s.held = s.held.filter(([, h]) => h.participantId !== p.participantId)
  }
}
function budget(n: number) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 1_000_000) deny('invalid')
  return n
}

export async function openDurable(
  linked: ReturnType<typeof linkHosting>,
  type: string,
  roomId: string,
  options: DurableOptions,
): Reply<DurableRoom> {
  let release: (() => void) | undefined
  try {
    const room = linked.room(type)
    if (!room.report.recoverable || !room.spec.commands) deny('unsupported')
    const { slot = roomId, seed = 0, maxOutputs = 4096 } = options
    if (!z.uint32().safeParse(seed).success || !z.int().positive().safeParse(maxOutputs).success)
      deny('invalid')
    const {
      clock: { hz, source },
      capacity,
      execution,
    } = room.definition.spec
    const { history } = room.spec.commands
    const now =
      options.nowUs ?? (source === 'realtime' ? () => Math.floor(performance.now() * 1000) : () => 0)
    function readTime() {
      const v = now()
      if (!Number.isSafeInteger(v) || v < 0) deny('time')
      return v
    }
    let origin = readTime()
    const session = 'room-' + globalThis.crypto.randomUUID()
    const views = new Map<string, { peer: string; connection: Spectator }>()
    const connected = new Map<string, string>()
    let values: readonly number[] = []
    const lease = reserveRoom(roomId, room.paths.owner)
    release = () => {
      lease.release()
      views.clear()
      connected.clear()
    }
    const contract = {
      room: room.spec,
      policy: room.policy,
      definition: room.definition.spec,
      scenes: linked.project.ir.scenes,
      contexts: linked.project.ir.contexts,
    }
    const log = await claim<Archive>(
      roomId,
      options,
      'everlight.hosted-room',
      contract,
      (raw, term, revision) => {
        const state =
          raw === undefined ? undefined : decode(raw, linked.project, room, roomId, slot, term, revision)
        const initial = candidate(linked.project, room, roomId, seed, state)
        values = initial.values
        if (state) {
          if (state.outbox.length > maxOutputs) deny('capacity')
          if (state.halted) deny('halted')
          return state
        }
        if (initial.outputs.length > maxOutputs) deny('capacity')
        return {
          world: initial.world,
          participants: [],
          reservations: [],
          held: [],
          order: 0,
          outbox: initial.outputs.map((output, index) => ({ slot, revision: 1, index, output })),
          acknowledged: 0,
          halted: false,
        }
      },
      release,
    )
    // An injected monotonic clock restarts at its new origin. Virtual samples
    // without a clock are absolute offsets in the original simulation.
    if (source === 'virtual' && !options.nowUs && log.state.last) origin = log.state.last.sample.atUs
    const { ownerTerm } = log
    const address = { roomId, ownerTerm, generation: ownerTerm }
    const scope = (p: Participant) => ({ ...address, session, participantId: p.participantId })
    const seats = audience(address, [...room.fields.values()], () => ({
      ...point(log.state),
      values,
      halted: log.state.halted,
    }))
    const span = room.timing?.policy.decisionSteps
    const limit = Math.min(1_000_000, execution.maxSteps)
    const copy = () => structuredClone(log.state)
    function writable() {
      if (log.state.halted) deny('halted')
    }
    function detach(seat: string) {
      seats.revoke(seat)
      views.delete(seat)
      connected.delete(seat)
    }
    function verify(player: Participant, header: { scope: CommandScope; epoch: number }) {
      if (header.scope.participantId !== player.participantId) deny('authority')
      if (!sameData(header.scope, scope(player)) || player.epoch !== header.epoch) deny('stale')
      if (connected.get(player.seat) !== player.participantId) deny('stale')
    }
    function reserve(s: Archive, p: Participant, q: CommandRequest, receivedUs: number) {
      verify(p, q)
      const ledger = CommandLedger.restore(history, p)
      const step = stepAfter(receivedUs, hz)
      const result = ledger.submit(
        q,
        step,
        () => {
          if (
            !Number.isSafeInteger(receivedUs) ||
            receivedUs < 0 ||
            deadline(step, hz) > lastSimulationTick
          )
            deny('time')
          if (step <= s.world.clock.steps || deadline(step, hz) <= s.world.clock.elapsed)
            deny('lateInput')
          if (s.reservations.length >= capacity || s.order === Number.MAX_SAFE_INTEGER) deny('capacity')
          if ((p.entries.at(-1)?.outcome.step ?? 0) > step) deny('order')
          room.actions.authorize(p.peer, q)
          const used = keys(room, p.seat, q.id)
          if (used.length)
            for (const other of s.participants) {
              if (
                other.entries.some(
                  (e) =>
                    e.outcome.step === step &&
                    keys(room, other.seat, e.request.id).some((k) => used.includes(k)),
                )
              )
                deny('conflict')
            }
        },
        () => {
          const order = ++s.order
          s.reservations.push({ order, receivedOrder: order, receivedUs })
          return { order }
        },
      )
      Object.assign(p, ledger.save())
      return result
    }
    async function advance(steps: number, updateReceipt = false) {
      writable()
      for (let i = 0; i < budget(steps); i++) {
        const s = copy()
        if (source !== 'manual' && deadline(s.world.clock.steps + 1, hz) > s.world.clock.elapsed) break
        let executed
        try {
          executed = candidate(linked.project, room, roomId, seed, s, 'step')
        } catch (e) {
          await log.write({ ...log.state, halted: true })
          throw e
        }
        if (s.outbox.length + executed.outputs.length > maxOutputs) deny('capacity')
        s.world = executed.world
        for (const [index, output] of executed.outputs.entries())
          s.outbox.push({ slot, revision: log.revision + 1, index, output })
        if (updateReceipt && s.last) s.last.receipt = { seq: s.last.sample.seq, ...point(s) }
        await log.write(s)
        values = executed.values
      }
      return point(log.state)
    }
    function decisionStatus(number: number): DecisionResult {
      return {
        number,
        ...point(log.state),
        status: activeDecision(log.state, room) ? 'budget' : 'completed',
      }
    }
    async function resume(number: number, maxSteps: number) {
      const d = log.state.decision
      if (!d || d.number !== number || !span) deny('order')
      await advance(Math.min(budget(maxSteps), d.after + span - log.state.world.clock.steps))
      return decisionStatus(number)
    }
    const controller: DurableRoom = {
      join: (seat, peer, participantId) =>
        log.run(async () => {
          writable()
          if (
            !id.safeParse(seat).success ||
            !id.safeParse(peer).success ||
            (room.timing && !room.timing.policy.seats.includes(seat))
          )
            deny('authority')
          const s = copy()
          let p = occupant(s, seat)
          if (participantId !== undefined) {
            if (!p || p.participantId !== participantId || p.peer !== peer) deny('authority')
            p.epoch++
          } else {
            if (activeDecision(s, room)) deny('busy')
            retire(s, seat)
            p = {
              participantId: 'player-' + globalThis.crypto.randomUUID(),
              seat,
              peer,
              epoch: 1,
              retired: false,
              accepted: 0,
              finalized: 0,
              entries: [],
            }
            s.participants.push(p)
          }
          await log.write(s)
          detach(seat)
          connected.set(seat, p.participantId)
          return freeze({ scope: scope(p), epoch: p.epoch })
        }),
      exchange: (seat, input) =>
        detached(
          () => ({ message: readCommand(input), at: readTime() }),
          ({ message, at }) =>
            log.run(async () => {
              const s = copy()
              const p = occupant(s, seat) ?? deny('authority')
              verify(p, message)
              const q = message.kind === 'lookup' ? message.request : message
              if (q.scope.participantId !== p.participantId) deny('authority')
              if (q.scope.roomId !== roomId) deny('stale')
              const ledger = CommandLedger.restore(history, p)
              if (s.halted) ledger.halt()
              let outcome = ledger.lookup(q)
              if (message.kind === 'submit') {
                if (span && source === 'manual') deny('driver')
                if (outcome.kind === 'expired') deny('expired')
                if (outcome.kind === 'notAccepted') {
                  writable()
                  if (s.world.status === 'paused') deny('paused')
                  const us = s.world.clock.elapsed + (source === 'manual' ? 0 : Math.max(0, at - origin))
                  outcome = reserve(s, p, q, us)
                  await log.write(s)
                }
              }
              return freeze({
                version: 2 as const,
                scope: scope(p),
                epoch: p.epoch,
                sequence: q.sequence,
                requestEpoch: q.epoch,
                ...outcome,
              })
            }),
        ),
      detach,
      revoke: (seat) =>
        log.run(async () => {
          if (activeDecision(log.state, room)) deny('busy')
          const s = copy()
          retire(s, seat)
          await log.write(s)
          detach(seat)
        }),
      poll: (seat, peer, after) =>
        log.run(() => {
          const p = occupant(log.state, seat)
          if (p && p.peer !== peer) deny('authority')
          let feed = views.get(seat)
          if (!feed) {
            feed = { peer, connection: take(seats.watch(seat, peer)) }
            views.set(seat, feed)
          }
          if (feed.peer !== peer) deny('authority')
          return take(feed.connection.poll(after))
        }),
      step: (count = 1) =>
        log.run(() => {
          if (source !== 'manual' || span) deny('driver')
          return advance(count)
        }),
      decide: (input, maxSteps = span ?? 0) =>
        detached(
          () => parse(input),
          (decision) =>
            log.run(async () => {
              writable()
              budget(maxSteps)
              if (source !== 'manual' || !span || !room.timing) deny('driver')
              const s = copy()
              if (s.decision?.number === decision.number) {
                if (!sameData(s.decision, decision)) deny('conflict')
                return decisionStatus(decision.number)
              }
              if (activeDecision(s, room)) deny('busy')
              if (decision.number !== (s.decision?.number ?? 0) + 1) deny('order')
              if (decision.after !== s.world.clock.steps) deny('stale')
              const filled = new Set<string>()
              for (const row of decision.rows) {
                const p =
                  s.participants.find((p) => p.participantId === row.participantId && !p.retired) ??
                  deny('authority')
                if (filled.has(p.seat)) deny('conflict')
                filled.add(p.seat)
                for (const q of row.actions) {
                  if (q.sequence !== p.accepted + 1) deny('order')
                  reserve(s, p, q, s.world.clock.elapsed)
                }
              }
              if (filled.size !== room.timing.policy.seats.length)
                return { number: decision.number, ...point(s), status: 'waiting' as const }
              s.decision = decision
              await log.write(s)
              return resume(decision.number, maxSteps)
            }),
        ),
      resume: (number, maxSteps = span ?? 0) => log.run(() => resume(number, maxSteps)),
      sample: (input, maxSteps = limit) =>
        detached(
          () => {
            checkTree(input)
            return sampleSchema.parse(input)
          },
          (sample) =>
            log.run(async () => {
              writable()
              budget(maxSteps)
              if (source === 'manual' || sample.source !== source) deny('driver')
              const last = log.state.last
              if (last && last.sample.seq === sample.seq) {
                if (!sameSample(last.sample, sample)) deny('conflict')
                return freeze({ ...last.receipt })
              }
              if (last && sample.seq < last.sample.seq) deny('expired')
              if (sample.seq !== (last?.sample.seq ?? 0) + 1) deny('order')
              if (sample.atUs < origin) deny('time')
              const s = copy()
              const paused = s.world.status === 'paused'
              let change: 'pause' | 'resume' | undefined
              for (const op of ['pause', 'resume'] as const) {
                for (const target of sample[op] ?? []) {
                  if (change) deny('conflict')
                  if (target !== roomId) deny('owner')
                  if (paused !== (op === 'resume')) deny('paused')
                  change = op
                }
              }
              const seconds = fundingSeconds(sample.atUs - origin)
              s.world = candidate(linked.project, room, roomId, seed, s, { seconds, change }).world
              s.last = { sample, receipt: { seq: sample.seq, ...point(s) } }
              await log.write(s)
              origin = sample.atUs
              if (!paused) await advance(Math.min(limit, maxSteps), true)
              return freeze({ ...log.state.last!.receipt })
            }),
        ),
      drain: (maxSteps = limit) =>
        log.run(() => {
          if (source === 'manual') deny('driver')
          const steps = Math.min(limit, budget(maxSteps))
          writable()
          if (log.state.world.status === 'paused') return point(log.state)
          return advance(steps)
        }),
      inspect: () =>
        log.run(() =>
          freeze({
            ...address,
            ...point(log.state),
            revision: log.revision,
            halted: log.state.halted,
            paused: log.state.world.status === 'paused',
            participants: log.state.participants.map((p) => ({
              seat: p.seat,
              participantId: p.participantId,
              acceptedThrough: p.accepted,
              finalizedThrough: p.finalized,
            })),
            outbox: structuredClone(log.state.outbox),
            acknowledged: log.state.acknowledged,
            seq: log.state.last?.sample.seq ?? 0,
          }),
        ),
      flush: (receive) =>
        log.run(async () => {
          let sent = 0
          while (log.state.outbox.length) {
            const revision = log.state.outbox[0].revision
            const batch = log.state.outbox.filter((o) => o.revision === revision)
            for (const item of batch) {
              await log.current()
              await receive(freeze(structuredClone(item)), ownerTerm)
              sent++
            }
            await log.write({
              ...log.state,
              acknowledged: revision,
              outbox: log.state.outbox.slice(batch.length),
            })
          }
          return sent
        }),
      close: log.close,
    }
    return ok(Object.freeze(controller))
  } catch (e) {
    release?.()
    return err(asIssue(e, 'runtime', 'hosting.invalid'))
  }
}
