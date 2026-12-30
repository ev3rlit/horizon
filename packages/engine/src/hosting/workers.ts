/**
 * Keep rooms on Node worker threads with bounded per-seat queues and explicit recovery.
 * @module
 */
import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, err, issue, ok, type Result } from '../result.js'
import { readCommand } from './commands.js'
import { reserveRoom, type Reservation } from './reservation.js'
import type { ServerRoom } from './server-room.js'
import type {
  Operation,
  Reply,
  RoomAssignment,
  Startup,
  Work,
  WorkerAddress,
} from './worker-protocol.js'

export type {
  ResidentRoom,
  WorkerAddress,
  RoomAssignment,
  WorkerBudget,
  WorkerRoomFactory,
} from './worker-protocol.js'

const positive = z.int().positive()
const bounds = z.strictObject({
  roomsPerWorker: positive.default(8),
  heapMb: positive.min(16).default(256),
  maxSteps: positive.default(12),
  pending: positive.default(64),
  outputs: positive.default(64),
  requestsPerRoom: positive.default(32),
  requestsPerSeat: positive.default(8),
  bytesPerSeat: positive.default(64 * 1024),
  maxLagMs: z.number().positive().default(1000),
})
const assignment = z.strictObject({
  roomId: id,
  type: id,
  recovery: z.enum(['volatile', 'durable']),
  mode: z.enum(['create', 'resume']),
  data: z.unknown().optional(),
})
export type WorkerLimits = z.input<typeof bounds>
export type RoomWorkerOptions = Readonly<{
  /** Trusted local deployment module exporting openWorkerRoom. Never accept this URL from a player. */
  program: URL
  size: number
  limits?: WorkerLimits
  nowUs?: () => number
}>
export interface WorkerRoom extends ServerRoom {
  readonly address: WorkerAddress
  /** Dispatch a host-only operation to this room's driver in submission order. */
  control(input: unknown): Promise<Result<unknown>>
}
export interface RoomWorkers {
  /** Reserve a single room for its lifetime. Durable recovery requires a fresh resume request. */
  open(spec: RoomAssignment): Promise<Result<WorkerRoom>>
  /** Fence a completed operation again immediately before publishing it to a client. */
  current(address: WorkerAddress): boolean
  /** Invalidate assignments before terminating a failed or unresponsive worker. */
  terminate(worker: number): Promise<void>
  /** Read queue, resource, and transport totals for this supervisor. */
  inspect(): Readonly<{
    workers: number
    rooms: number
    outstanding: number
    peak: number
    refused: number
    stale: number
    sentBytes: number
    receivedBytes: number
    assignments: readonly WorkerAddress[]
  }>
  /** Drain accepted requests, release every room and join each worker. */
  close(): Promise<void>
}
type Job = { work: Work; started: number; done(result: Result<unknown>): void }
type Lane = { index: number; thread: Worker; slots: Set<Slot>; stopped?: Promise<void> }
type Slot = {
  lane: Lane
  reservation: Reservation
  address: WorkerAddress
  queue: Job[]
  active?: Job
  next: number
  ready: boolean
  opening?: Promise<Result<unknown>>
  closing?: Promise<Result<void>>
  seats: Map<string, { requests: number; bytes: number }>
}
const fail = (key: string) => err(issue('hosting.' + key, { kind: 'rejection' }))
const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
// A lookup wraps the exact original order in another authenticated header.
// Reserve at most one extra envelope. Neither the original payload nor any
// unvalidated fields may consume that allowance. Routing counters can grow
// after reconnect or reassignment, so use their minimum widths for the order.
function fitsLookup({ address, op }: Work, limit: number) {
  if (op.kind !== 'exchange' || op.input?.kind !== 'lookup') return false
  const original: Work = {
    address: { ...address, worker: 0, generation: 1, ownerTerm: 1 },
    request: 1,
    atUs: 0,
    op: { ...op, input: op.input.request },
  }
  return sizeOf(original) <= limit && readCommand(op.input).kind === 'lookup'
}
function sameOwner(a: WorkerAddress, b: WorkerAddress) {
  return (
    a.roomId === b.roomId &&
    a.worker === b.worker &&
    a.generation === b.generation &&
    a.ownerTerm === b.ownerTerm
  )
}

/** Run a trusted room factory on persistent workers. An exited room never replays unconfirmed commands. */
export function roomWorkers(options: RoomWorkerOptions): RoomWorkers {
  const size = z.int().min(1).max(16).parse(options.size)
  const limits = bounds.parse(options.limits ?? {})
  const program = new URL(options.program)
  if (program.protocol !== 'file:') throw new TypeError('Expected a local worker module')
  const nowUs = options.nowUs ?? (() => Math.floor(performance.now() * 1000))
  const lanes = new Map<number, Lane>()
  const slots = new Map<string, Slot>()
  let generation = 0,
    outstanding = 0,
    peak = 0,
    refused = 0,
    stale = 0,
    sentBytes = 0,
    receivedBytes = 0
  let closing: Promise<void> | undefined
  const capacity = () => {
    refused++
    return fail('capacity')
  }
  const owned = (slot: Slot) => slots.get(slot.address.roomId) === slot && !slot.lane.stopped
  function release(slot: Slot) {
    if (slots.get(slot.address.roomId) !== slot) return
    slots.delete(slot.address.roomId)
    slot.lane.slots.delete(slot)
    slot.reservation.release()
    slot.seats.clear()
  }
  function stop(lane: Lane) {
    if (lane.stopped) return lane.stopped
    // Keep the reservation until the thread is actually dead. SQLite recovery
    // may not race with an old owner finishing its last write.
    lane.stopped = lane.thread.terminate().then(() => {
      for (const slot of lane.slots) release(slot)
      lanes.delete(lane.index)
    })
    for (const slot of lane.slots) {
      slot.active?.done(fail('unknown'))
      slot.active = undefined
      for (const job of slot.queue.splice(0)) job.done(fail('stale'))
    }
    return lane.stopped
  }
  function pump(slot: Slot) {
    if (!owned(slot) || slot.active) return
    const next = slot.queue.shift()
    if (!next) return
    slot.active = next
    try {
      slot.lane.thread.postMessage(next.work)
    } catch {
      void stop(slot.lane)
    }
  }
  function receive(lane: Lane, reply: Reply) {
    const slot = slots.get(reply.address.roomId)
    if (
      !slot ||
      !owned(slot) ||
      slot.lane !== lane ||
      !sameOwner(slot.address, reply.address) ||
      !slot.active ||
      slot.active.work.request !== reply.request
    ) {
      stale++
      return
    }
    const job = slot.active
    slot.active = undefined
    try {
      receivedBytes += sizeOf(reply)
    } catch {
      job.done(fail('unknown'))
      void stop(lane)
      return
    }
    if (!reply.result.ok && reply.result.error.code === 'hosting.capacity') refused++
    job.done(reply.result)
    // A hot room re-enters at the back of the worker's ready queue. No
    // pre-posted backlog can monopolize a worker or reorder a time sample.
    pump(slot)
  }
  function choose() {
    const counts = Array.from({ length: size }, (_, i) => {
      const lane = lanes.get(i)
      if (!lane) return 0
      if (lane.stopped || lane.slots.size >= limits.roomsPerWorker) return Infinity
      for (const slot of lane.slots) {
        const oldest = slot.active ?? slot.queue[0]
        if (oldest && performance.now() - oldest.started > limits.maxLagMs) return Infinity
      }
      return lane.slots.size
    })
    const min = Math.min(...counts)
    if (!Number.isFinite(min)) return
    const index = counts.indexOf(min)
    const current = lanes.get(index)
    if (current) return current
    const { maxSteps, pending, outputs } = limits
    const src = import.meta.url.endsWith('.ts')
    const thread = new Worker(
      new URL(src ? './worker-thread.ts' : './worker-thread.js', import.meta.url),
      {
        name: 'room-' + index,
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: limits.heapMb },
        workerData: { module: program.href, budget: { maxSteps, pending, outputs } } satisfies Startup,
      },
    )
    const lane: Lane = { index, thread, slots: new Set() }
    lanes.set(index, lane)
    thread.on('message', (reply: Reply) => receive(lane, reply))
    const fault = () => {
      void stop(lane)
    }
    thread.on('error', fault)
    thread.on('messageerror', fault)
    thread.once('exit', fault)
    return lane
  }

  function canSend(slot: Slot, op: Operation) {
    return owned(slot) && !slot.closing && (!closing || op.kind === 'close')
  }
  async function send<T>(slot: Slot, operation: Operation): Promise<Result<T>> {
    if (!canSend(slot, operation)) return fail('stale')
    let op: Operation, atUs: number
    try {
      checkTree(operation)
      op = structuredClone(operation)
      atUs = op.kind === 'close' ? 0 : nowUs()
    } catch {
      return fail('invalid')
    }
    // Reading the host clock can synchronously stop a lane, close the room
    // or enqueue another job. Admit against the resulting state.
    if (!canSend(slot, op)) return fail('stale')
    if (!Number.isSafeInteger(atUs) || atUs < 0) return fail('time')
    const count = slot.queue.length + Number(!!slot.active)
    const privileged =
      op.kind === 'control' ||
      op.kind === 'detach' ||
      op.kind === 'revoke' ||
      (op.kind === 'exchange' && op.input?.kind === 'lookup')
    // One additional queue for host operations and lookup. Close is unique
    // and has its own slot, even if the control queue is full.
    if (op.kind !== 'close' && count >= limits.requestsPerRoom * (privileged ? 2 : 1)) return capacity()
    const work: Work = { address: slot.address, request: slot.next + 1, atUs, op }
    let bytes: number
    try {
      bytes = sizeOf(work)
      if (
        op.kind !== 'close' &&
        bytes > limits.bytesPerSeat &&
        (bytes > limits.bytesPerSeat * 2 || !fitsLookup(work, limits.bytesPerSeat))
      )
        return capacity()
    } catch {
      return fail('invalid')
    }
    const seat = 'seat' in op && !privileged ? op.seat : undefined
    if (seat !== undefined) {
      const used = slot.seats.get(seat) ?? { requests: 0, bytes: 0 }
      if (used.requests >= limits.requestsPerSeat || used.bytes + bytes > limits.bytesPerSeat)
        return capacity()
      used.requests++
      used.bytes += bytes
      slot.seats.set(seat, used)
    }
    slot.next++
    outstanding++
    peak = Math.max(peak, outstanding)
    sentBytes += bytes
    return new Promise<Result<T>>((resolve) => {
      slot.queue.push({
        work,
        started: performance.now(),
        done(result) {
          outstanding--
          if (seat !== undefined) {
            const used = slot.seats.get(seat)!
            used.bytes -= bytes
            if (!--used.requests) slot.seats.delete(seat)
          }
          resolve(result as Result<T>)
        },
      })
      pump(slot)
    })
  }
  function closeRoom(slot: Slot) {
    if (!slot.closing) {
      slot.closing = send<void>(slot, { kind: 'close' }).then(async (result) => {
        if (result.ok) release(slot)
        else if (owned(slot)) await stop(slot.lane)
        return result
      })
    }
    return slot.closing
  }
  function proxy(slot: Slot): WorkerRoom {
    return {
      address: slot.address,
      join: (seat, peer, participantId) =>
        send(slot, {
          kind: 'join',
          seat,
          peer,
          ...(participantId === undefined ? {} : { participantId }),
        }),
      exchange: (seat, input) => send(slot, { kind: 'exchange', seat, input }),
      poll: (seat, peer, after) =>
        send(slot, { kind: 'poll', seat, peer, ...(after === undefined ? {} : { after }) }),
      revoke: (seat) => send(slot, { kind: 'revoke', seat }),
      detach: async (seat) => {
        await send(slot, { kind: 'detach', seat })
      },
      close: () => closeRoom(slot),
      control: (input) => send(slot, { kind: 'control', input }),
    }
  }
  return {
    async open(input) {
      if (closing) return fail('closed')
      let reservation: Reservation | undefined
      let slot: Slot | undefined
      try {
        checkTree(input)
        const parsed = assignment.safeParse(input)
        if (!parsed.success) return fail('invalid')
        const spec = parsed.data
        if (spec.mode === 'resume' && spec.recovery !== 'durable') return fail('unsupported')
        reservation = reserveRoom(spec.roomId)
        const lane = choose()
        if (!lane) {
          reservation.release()
          return capacity()
        }
        slot = {
          lane,
          reservation,
          address: Object.freeze({
            roomId: spec.roomId,
            worker: lane.index,
            ownerTerm: reservation.ownerTerm,
            generation: ++generation,
          }),
          queue: [],
          next: 0,
          ready: false,
          seats: new Map(),
        }
        lane.slots.add(slot)
        slots.set(spec.roomId, slot)
        slot.opening = send(slot, { kind: 'open', assignment: spec })
        const result = await slot.opening
        slot.opening = undefined
        if (!result.ok) {
          if (owned(slot)) release(slot)
          return result
        }
        if (!owned(slot) || closing || slot.closing) return fail('closed')
        slot.ready = true
        return ok(proxy(slot))
      } catch (error) {
        if (slot) await stop(slot.lane)
        else reservation?.release()
        return err(asIssue(error))
      }
    },
    current(address) {
      const slot = slots.get(address.roomId)
      return (
        !closing &&
        !!slot &&
        owned(slot) &&
        slot.ready &&
        !slot.closing &&
        sameOwner(slot.address, address)
      )
    },
    async terminate(index) {
      const lane = lanes.get(index)
      if (lane) await stop(lane)
    },
    inspect() {
      const assignments = Array.from(slots.values())
        .filter((s) => owned(s) && s.ready)
        .map((s) => s.address)
      return {
        workers: lanes.size,
        rooms: assignments.length,
        assignments,
        outstanding,
        peak,
        refused,
        stale,
        sentBytes,
        receivedBytes,
      }
    },
    close() {
      return (closing ??= (async () => {
        // Wait for in-flight factories to install or release their slot before sending close.
        await Promise.all(Array.from(slots.values(), (s) => s.opening))
        await Promise.all(Array.from(slots.values(), closeRoom))
        await Promise.all(Array.from(lanes.values(), stop))
      })())
    },
  }
}

export {
  openWorldRoom,
  publishWorldControl,
  worldControlSchema,
  type WorldControl,
  type WorldPublication,
} from './world-control.js'
