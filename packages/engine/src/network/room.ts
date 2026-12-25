import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import {
  asIssue,
  attempt,
  EngineFault,
  err,
  issue,
  ok,
  resultSchema,
  type EngineIssue,
  type Result,
} from '../result.js'
import { entrySchema, type SaveStore } from '../persistence/store.js'
import type { Output, SimulationOptions } from '../composition/simulation.js'
import type { Snapshot } from '../composition/snapshot.js'
import type { Ref, EventValue } from '../composition/schema.js'
import { captureValue } from '../composition/fields.js'
import { createHost, type Peer } from './server.js'
import { messageSchema, type Reply } from './schema.js'
import {
  decodeRoom,
  history,
  maxOutputs,
  roomData,
  roomPolicy,
  roomSession,
  slotSchema,
  type RoomPlan,
  type RoomState,
  type QueuedOutput,
} from './room-state.js'

export interface Room {
  readonly session: string
  readonly revision: number
  readonly tick: number
  readonly error?: EngineIssue
  exchange(peer: string, input: unknown): Promise<Result<Reply>>
  read(signal: Ref): number
  snapshot(): Snapshot
  /** Host-only archive. Never send this data to a replica. */
  archive(): RoomState
  outbox(): readonly QueuedOutput[]
  acknowledge(through: number): Promise<Result<number>>
  advanceTo(time: number): Promise<Result<number>>
  advanceToTick(tick: number): Promise<Result<number>>
  send(event: string, value?: EventValue, entity?: string): Promise<Result<readonly Output[]>>
  close(): Promise<void>
}

type Host = ReturnType<typeof createHost>
type Initial = Pick<SimulationOptions, 'seed' | 'inputs'>
const readResult = resultSchema(entrySchema.nullable())
const writeResult = resultSchema(z.int().positive())
const closed = () => err(issue('network.closed', { kind: 'rejection' }))
const storageError = () => err(issue('network.storage', { phase: 'effect' }))
const key = (slot: string) => 'network/rooms/' + slot

/** Create and resume both claim a unique session with a conditional write.
 * A subsequent writer can take over, but the old revision can never publish. */
export function rooms(plan: RoomPlan, store: SaveStore) {
  const { game, fields, actions } = plan
  const policy = roomPolicy(plan.ir)
  function stage(
    session: string,
    peers: Map<string, Peer>,
    snapshot?: RoomState['snapshot'],
    initial: Initial = {},
  ) {
    const emitted: Output[] = []
    const { seed, inputs } = initial
    const host = createHost(
      game,
      fields,
      actions,
      session,
      {
        seed,
        inputs,
        onEmit: (output) => emitted.push(output),
      },
      snapshot ? { snapshot } : undefined,
      peers,
    )
    return { host, peers, emitted }
  }
  type Stage = ReturnType<typeof stage>

  /** Only the scratch simulation is allowed to see an in-flight write.
   * All host outputs are data in the same record as their state change. */
  async function persist(
    slot: string,
    expected: number,
    candidate: Stage,
    prior: readonly QueuedOutput[],
  ) {
    const revision = expected + 1
    const queued = candidate.emitted.map((output, index) => ({ revision, index, output }))
    const record = attempt(
      () => {
        if (prior.length + queued.length > maxOutputs)
          throw new EngineFault(
            issue('network.outboxFull', { kind: 'rejection', context: { committed: false } }),
          )
        return roomData({
          kind: 'everlight.room',
          version: 1,
          slot,
          revision,
          policy,
          snapshot: candidate.host.snapshot(),
          history: history(candidate.peers),
          outbox: [...prior, ...queued],
        })
      },
      'validation',
      'network.invalidRoom',
    )
    if (!record.ok) return record
    try {
      const received = await store.write(key(slot), expected, JSON.stringify(record.value))
      checkTree(received)
      const result = writeResult.parse(received)
      if (!result.ok) return err(result.error)
      if (result.value !== revision)
        return err(issue('save.receipt', { kind: 'invariant', phase: 'effect' }))
      return record
    } catch (e) {
      return err(asIssue(e, 'effect', 'save.write'))
    }
  }

  function active(current: Stage, state: RoomState): Room {
    const { slot } = state
    const { session } = current.host
    let tail = Promise.resolve(),
      depth = 0,
      accepting = true,
      fenced = false
    let fault: EngineIssue | undefined
    function enqueue<T>(job: () => Promise<Result<T>> | Result<T>): Promise<Result<T>> {
      if (!accepting) return Promise.resolve(closed())
      if (depth >= 64) return Promise.resolve(err(issue('network.backpressure', { kind: 'rejection' })))
      depth++
      const pending = tail.then(async (): Promise<Result<T>> => {
        try {
          return fenced ? closed() : await job()
        } catch (e) {
          return err(asIssue(e, 'runtime', 'network.room'))
        } finally {
          depth--
        }
      })
      tail = pending.then(() => {})
      return pending
    }
    async function publish(candidate: Stage, prior: readonly QueuedOutput[]) {
      const saved = await persist(slot, state.revision, candidate, prior)
      if (!saved.ok) {
        if (saved.error.code === 'network.outboxFull') return saved
        // The store may have committed and lost its response. Until reopened
        // we can neither serve old data nor accept a second operation.
        fault = saved.error
        accepting = false
        fenced = true
        current.host.dispose()
        return storageError()
      }
      const before = current
      state = saved.value
      candidate.emitted.length = 0
      current = candidate
      if (before !== current) before.host.dispose()
      return ok(state.revision)
    }
    async function change<T>(execute: (host: Host) => Result<T>, peer?: string): Promise<Result<T>> {
      const peers = new Map(current.peers)
      // Only a writing peer can advance its receipt window. Read-only joins
      // and polls use the published host, in the same serial queue.
      if (peer !== undefined) {
        const prior = peers.get(peer)
        if (prior) peers.set(peer, { ...prior, history: new Map(prior.history) })
      }
      const candidate = stage(session, peers, state.snapshot)
      try {
        const result = execute(candidate.host)
        if (!result.ok) {
          if (peer !== undefined) return result
          // A rejection may still consume a scheduled input, advance the
          // clock or follow an earlier commit. Preserve that progress. A
          // remote rule rejection is a successful message with a receipt.
          if (!candidate.emitted.length && sameData(candidate.host.snapshot(), state.snapshot))
            return result
        }
        const saved = await publish(candidate, state.outbox)
        return saved.ok ? result : saved
      } finally {
        if (candidate !== current) candidate.host.dispose()
      }
    }
    function exchange(peer: string, input: unknown): Promise<Result<Reply>> {
      const parsed = attempt(
        () => {
          checkTree(input)
          return freeze(messageSchema.parse(input))
        },
        'validation',
        'network.exchange',
      )
      if (!parsed.ok) return Promise.resolve(parsed)
      const message = parsed.value
      return enqueue(() => {
        if (
          (message.kind === 'command' || message.kind === 'act') &&
          message.sequence > (current.peers.get(peer)?.processed ?? 0)
        )
          return change((host) => host.exchange(peer, message), peer)
        return current.host.exchange(peer, message)
      })
    }
    return Object.freeze({
      session,
      exchange,
      get revision() {
        return state.revision
      },
      get tick() {
        return state.snapshot.tick
      },
      get error() {
        return fault
      },
      read: (signal: Ref) => current.host.read(signal),
      snapshot: () => current.host.snapshot(),
      archive: () => state,
      outbox: (): readonly QueuedOutput[] => state.outbox,
      acknowledge(through: number): Promise<Result<number>> {
        if (!Number.isSafeInteger(through) || through <= 0 || through > state.revision)
          return Promise.resolve(err(issue('network.ack', { kind: 'rejection' })))
        return enqueue(() => {
          const next = state.outbox.filter((item) => item.revision > through)
          return next.length === state.outbox.length ? ok(state.revision) : publish(current, next)
        })
      },
      advanceTo: (time: number) => enqueue(() => change((host) => host.advanceTo(time))),
      advanceToTick: (tick: number) => enqueue(() => change((host) => host.advanceToTick(tick))),
      send(event: string, value: EventValue = 1, entity?: string) {
        // Freeze the message before waiting behind any asynchronous store write.
        if (!accepting) return Promise.resolve(closed())
        const captured = attempt(() => captureValue(game.fieldsFor(event), value, event, entity))
        if (!captured.ok) return Promise.resolve(captured)
        return enqueue(() => change((host) => host.send(event, captured.value, entity)))
      },
      async close() {
        accepting = false
        await tail
        current.host.dispose()
      },
    })
  }

  async function open(slot: string, initial?: Initial): Promise<Result<Room>> {
    let candidate: Stage | undefined
    let phase: 'validation' | 'effect' | 'runtime' = 'validation'
    try {
      slotSchema.parse(slot)
      let previous: RoomState | undefined
      let peers = new Map<string, Peer>()
      if (!initial) {
        phase = 'effect'
        const result = await store.read(key(slot))
        checkTree(result)
        const read = readResult.parse(result)
        if (!read.ok) return err(read.error)
        if (!read.value) return err(issue('save.missing', { kind: 'rejection', phase }))
        phase = 'validation'
        const loaded = decodeRoom(plan, slot, read.value.revision, read.value.text)
        previous = loaded.state
        peers = loaded.peers
      }
      const expected = previous?.revision ?? 0
      const session = roomSession(slot, expected + 1)
      if (!previous) phase = 'runtime'
      candidate = stage(session, peers, previous?.snapshot, initial)
      const saved = await persist(slot, expected, candidate, previous?.outbox ?? [])
      if (!saved.ok) return saved
      candidate.emitted.length = 0
      const result = active(candidate, saved.value)
      candidate = undefined
      return ok(result)
    } catch (e) {
      return err(asIssue(e, phase, 'network.openRoom'))
    } finally {
      candidate?.host.dispose()
    }
  }
  return Object.freeze({
    create: (slot: string, options: Initial = {}) => open(slot, options),
    resume: (slot: string) => open(slot),
  })
}
