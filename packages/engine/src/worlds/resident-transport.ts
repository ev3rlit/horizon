import { badReceipt, releaseLease } from '../cpu/cleanup.js'
import type { CpuLease } from '../cpu/internal.js'
import { encode, encodeCheckpoint } from '../cpu/wire.js'
import { sameData } from '../declarations.js'
import { asIssue, EngineFault, issue } from '../result.js'
import type { LinkedProject } from './definition.js'
import { cancelled } from './evaluate.js'
import { fail, type WorldLimits } from './resident.js'
import type { State } from './resident-command.js'
import {
  ownerHandler,
  type Command,
  type Image,
  type Installation,
  type Packet,
  type Reply,
  type Rows,
} from './resident-worker.js'
import type { WorldSnapshot } from './snapshot.js'

export type Work = { slot: number; command: Command }
type Log = Rows & { expected: number; bytes: number }
type Lane = {
  image?: Image
  log: Log[]
  staged: Log[]
  dirty: boolean
  bytes: number
  imageBytes: number
}
export function checkSize(limit: number, actual: number) {
  if (actual > limit) fail('workerCapacity', [], { limit, actual })
}
export function bytes(value: unknown) {
  return encode(value).size
}
export function checksum(buffer: Uint8Array) {
  let hash = 2166136261
  for (let i = 0; i < buffer.length; i++) hash = Math.imul(hash ^ buffer[i], 16777619)
  return hash >>> 0
}
function pack(rows: Command[]): Rows {
  const saved: WorldSnapshot[] = []
  const seen = new Map<unknown, number>()
  return {
    rows: rows.map((row) => {
      if (row.op !== 'restore' || row.saved !== undefined) return row
      const [snapshot, ...args] = row.args
      let index = seen.get(snapshot)
      if (index === undefined) {
        index = saved.push(snapshot as WorldSnapshot) - 1
        seen.set(snapshot, index)
      }
      return { ...row, args: [null, ...args], saved: index }
    }),
    saved,
  }
}
function signature(replies: Reply[]) {
  // Scratch allocation and local context counters depend on the physical
  // owner. Their observable counterparts are maintained by the coordinator.
  return checksum(
    encode(
      replies.map((reply) => ({
        ...reply,
        changed: reply.changed.map(({ scratch: _, ...meta }) => meta),
      })),
    ).parts[0],
  )
}
function log(rows: Rows, replies: Reply[]): Log {
  return { ...rows, expected: signature(replies), bytes: bytes(rows) }
}
async function settle<T>(operations: Promise<T>[]) {
  const results = await Promise.allSettled(operations)
  return results.map((r) => {
    if (r.status === 'rejected') throw r.reason
    return r.value
  })
}

/** Hold a confirmed image and a bounded journal outside each owner. Neither
 * a discarded suffix nor a lost acknowledgement can re-emit a game output. */
export class Owners {
  readonly slots: number[]
  private readonly lanes: Lane[]
  private readonly local
  private readonly size: number
  private queueBytes = 0
  private hostBytes = 0
  private provisional = 0
  private readonly isolated = new Set<number>()
  private touched = new Set<number>()
  private lost = new Set<number>()
  commit = 0
  lastPublished = 0
  private lastImage = 0
  private checkpointDue?: State
  private tainted = false
  private initialCharge = 0
  constructor(
    library: LinkedProject,
    private readonly source: Installation,
    readonly limits: WorldLimits,
    readonly lease?: CpuLease,
    reserved = 0,
  ) {
    this.initialCharge = reserved
    this.slots = Array.from({ length: lease?.slots.length ?? 1 }, (_, i) => i)
    this.lanes = this.slots.map(() => ({ log: [], staged: [], dirty: false, bytes: 0, imageBytes: 0 }))
    this.local = lease ? undefined : ownerHandler(library)
    this.size = bytes(source)
    if (lease) checkSize(limits.installBytes, this.size)
    if (lease) limits.managedBytes = Math.min(limits.managedBytes, lease.capacity)
    this.reserve()
  }
  get managed() {
    return (
      this.queueBytes +
      this.hostBytes +
      this.provisional +
      this.size * (this.lease ? this.slots.length + 1 : 1) +
      this.lanes.reduce((n, l) => n + l.bytes + l.imageBytes, 0)
    )
  }
  private reserve(delta = 0) {
    const amount = this.managed + delta
    checkSize(this.limits.managedBytes, amount)
    if (this.lease?.active) this.lease.resize(Math.max(this.initialCharge, amount))
  }
  installed() {
    this.initialCharge = 0
    this.reserve()
    this.lease?.installComplete()
  }
  preventReuse() {
    this.tainted = true
  }
  adjustQueue(delta: number) {
    this.reserve(delta)
    this.queueBytes += delta
  }
  private async call(slot: number, data: Packet, signal?: AbortSignal, receipt?: { bytes?: number }) {
    if (this.isolated.has(slot)) fail('workerRecovery', [], { slot, lastPublished: this.lastPublished })
    if (signal?.aborted) throw cancelled()
    const phase = data.phase === 'attach' ? 'checkpoint' : data.phase === 'finish' ? 'run' : data.phase
    const payload = data.phase === 'attach' ? encodeCheckpoint(data).size : bytes(data)
    const limit =
      phase === 'checkpoint'
        ? this.limits.checkpointBytes
        : phase === 'install'
          ? this.limits.installBytes
          : this.limits.requestBytes
    if (this.lease) checkSize(limit, payload)
    checkSize(this.limits.managedBytes, this.managed + payload)
    let raw: unknown
    try {
      raw = this.lease
        ? await this.lease.call(slot, 'resident', data, {
            phase,
            computation: data.phase === 'run' && data.rows.length > 0,
            signal,
            timeoutMs: this.limits.timeoutMs,
            maxChunkBytes: this.limits.maxChunkBytes,
            receipt,
          })
        : await this.local!(data, slot)
    } catch (error) {
      const { code } = asIssue(error)
      if (
        this.lease &&
        [
          'world.workerExit',
          'world.cancelled',
          'world.workerTimeout',
          'world.workerCapacity',
          'world.workerProtocol',
        ].includes(code)
      )
        this.lost.add(slot)
      throw error
    }
    const result = raw as { phase: string; baseCommit: number; value: unknown }
    if (!result || result.phase !== data.phase || result.baseCommit !== data.baseCommit)
      fail('workerProtocol')
    if (this.lease)
      checkSize(
        phase === 'checkpoint' ? this.limits.checkpointBytes : this.limits.replyBytes,
        receipt?.bytes ?? bytes(result),
      )
    return result.value
  }
  private async start(slot: number) {
    const build = await this.call(slot, {
      phase: 'install',
      baseCommit: this.commit,
      source: this.source,
    })
    if (build !== this.source.build) fail('workerProtocol')
    const { image } = this.lanes[slot]
    if (image)
      return (await this.call(slot, {
        phase: 'attach',
        baseCommit: this.commit,
        image,
      })) as Reply['changed']
    return []
  }
  saveHost(size: number) {
    this.reserve(size - this.hostBytes)
    this.hostBytes = size
  }
  async install(commit = 0, images?: Image[]) {
    this.lastImage = this.commit = commit
    if (images) {
      if (images.length !== this.slots.length) fail('snapshot', ['resume'])
      for (const [slot, image] of images.entries()) {
        this.lanes[slot].image = image
        this.lanes[slot].imageBytes = encodeCheckpoint(image).size
        checkSize(this.limits.checkpointBytes, this.lanes[slot].imageBytes)
      }
    }
    this.reserve()
    return settle(this.slots.map((slot) => this.start(slot)))
  }
  private async invoke(slot: number, packet: Rows, signal?: AbortSignal) {
    const replies = (await this.call(
      slot,
      { phase: 'run', baseCommit: this.commit, ...packet },
      signal,
    )) as Reply[]
    if (!Array.isArray(replies) || replies.length !== packet.rows.length) fail('workerProtocol')
    for (const [i, row] of packet.rows.entries()) {
      const reply = replies[i]
      if (
        !reply ||
        !Number.isSafeInteger(reply.contextDelta) ||
        reply.contextDelta < 0 ||
        row.ordinal !== reply.ordinal ||
        !sameData(row.path, reply.path) ||
        row.worldId !== reply.worldId ||
        row.generation !== reply.generation ||
        row.expectedStep !== reply.expectedStep ||
        !Array.isArray(reply.outputs) ||
        !Array.isArray(reply.changed) ||
        !Array.isArray(reply.issues) ||
        (reply.allocated !== undefined && row.allocate !== reply.allocated)
      )
        fail('workerProtocol')
      for (const metadata of reply.changed) {
        if (
          !metadata.handle ||
          !Number.isSafeInteger(metadata.handle.generation) ||
          !Number.isSafeInteger(metadata.clock.steps)
        )
          fail('workerProtocol')
        if (
          metadata.handle.id === row.worldId &&
          (!reply.error || row.generation !== undefined) &&
          metadata.handle.generation !== (reply.allocated ?? row.generation)
        )
          fail('workerProtocol')
      }
    }
    return replies
  }
  // A manual step can straddle several packets. Keep its original boundary:
  // validate the complete count once and deliver mail only on the last slice.
  private async execute(slot: number, packet: Rows, signal?: AbortSignal): Promise<Reply[]> {
    const result: Reply[] = []
    let pending: Command[] = []
    let attempts = 0
    const limit = this.limits.attemptsPerPacket
    const flush = async () => {
      if (pending.length)
        result.push(...(await this.invoke(slot, { rows: pending, saved: packet.saved }, signal)))
      pending = []
      attempts = 0
    }
    for (const row of packet.rows) {
      const count =
        row.op === 'step' &&
        typeof row.args[1] === 'number' &&
        Number.isSafeInteger(row.args[1]) &&
        row.args[1] > 0 &&
        row.args[1] <= 1000000
          ? row.args[1]
          : 1
      if (attempts + count > limit) await flush()
      if (count <= limit) {
        pending.push(row)
        attempts += count
        continue
      }
      const outputs: Reply['outputs'] = []
      const issues: Reply['issues'] = []
      for (let offset = 0; offset < count; offset += limit) {
        const part: Command = {
          ...row,
          op: 'manualSlice',
          expectedStep: row.expectedStep! + offset,
          args: [row.args[0], count, offset, Math.min(limit, count - offset)],
        }
        const [reply] = await this.invoke(slot, { rows: [part], saved: [] }, signal)
        outputs.push(...reply.outputs)
        issues.push(...reply.issues)
        if (reply.error || offset + limit >= count) {
          result.push({ ...reply, outputs, issues })
          break
        }
      }
    }
    await flush()
    return result
  }
  private async rebuild(slot: number, replace: boolean) {
    this.preventReuse()
    const lane = this.lanes[slot]
    try {
      if (replace) await this.lease?.replace(slot)
      this.lost.delete(slot)
      await this.start(slot)
      for (const batch of [...lane.log, ...lane.staged]) {
        const rows = { rows: batch.rows, saved: batch.saved }
        const result = await this.execute(slot, rows)
        if (signature(result) !== batch.expected) fail('workerProtocol')
      }
    } catch (error) {
      this.isolated.add(slot)
      throw new EngineFault(
        issue('world.workerRecovery', {
          cause: asIssue(error),
          context: { slot, lastPublished: this.lastPublished },
        }),
      )
    }
  }
  async run(work: Work[], write: boolean, stop: boolean, signal?: AbortSignal) {
    if (write && this.checkpointDue) {
      const state = this.checkpointDue
      this.checkpointDue = undefined
      await this.checkpoint(state)
    }
    const groups = new Map<number, Command[]>()
    for (const { slot, command } of work) {
      if (!groups.has(slot)) groups.set(slot, [])
      groups.get(slot)!.push(command)
    }
    const received = await settle(
      [...groups].map(async ([slot, commands]) => {
        const lane = this.lanes[slot]
        this.touched.add(slot)
        lane.dirty ||= write
        const replies: Reply[] = []
        for (let i = 0; i < commands.length; i += this.limits.attemptsPerPacket) {
          const body = pack(commands.slice(i, i + this.limits.attemptsPerPacket))
          try {
            const received = await this.execute(slot, body, signal)
            if (write) {
              const delta = bytes(body) + bytes(received)
              this.reserve(delta)
              this.provisional += delta
            }
            replies.push(...received)
          } catch (error) {
            if (asIssue(error).code === 'world.workerProtocol') this.lost.add(slot)
            throw error
          }
          if (stop && replies.some((r) => r.error)) break
        }
        return { slot, commands, replies }
      }),
    )
    const ordered = received.flatMap((r) => r.replies).sort((a, b) => a.ordinal - b.ordinal)
    const first = stop ? ordered.find((r) => r.error)?.ordinal : undefined
    if (write)
      await settle(
        received.map(async ({ slot, commands, replies }) => {
          const lane = this.lanes[slot]
          const accepted = first === undefined ? replies : replies.filter((r) => r.ordinal <= first)
          const count = accepted.length
          for (let i = 0; i < count; i += this.limits.attemptsPerPacket) {
            const packet = pack(commands.slice(i, Math.min(count, i + this.limits.attemptsPerPacket)))
            const entry = log(packet, accepted.slice(i, i + this.limits.attemptsPerPacket))
            lane.staged.push(entry)
          }
          if (count < replies.length) await this.rebuild(slot, false)
        }),
      )
    return first === undefined ? ordered : ordered.filter((r) => r.ordinal <= first)
  }
  private async capture(slot: number) {
    const request = { phase: 'checkpoint', baseCommit: this.commit } as const
    const receipt: { bytes?: number } = {}
    const image = (await this.call(slot, request, undefined, receipt)) as Image
    if (
      !image ||
      !Array.isArray(image.worlds) ||
      !Array.isArray(image.roots) ||
      !Array.isArray(image.connections)
    )
      fail('workerProtocol')
    // The verified packet accounts for every image byte. Only the small
    // envelope varies with the commit number. Local calls have no receipt.
    const size =
      receipt.bytes === undefined
        ? encodeCheckpoint(image).size
        : receipt.bytes - (bytes({ ...request, value: null }) - bytes(null))
    if (size <= 0) fail('workerProtocol')
    checkSize(this.limits.checkpointBytes, size)
    return { image, size }
  }
  async checkpoint(state: State) {
    const images = await settle(this.slots.map((slot) => this.capture(slot)))
    // Validate the published metadata before replacing any recovery journal.
    // The simulation payload stays in its decoded form, without re-encoding it.
    const remaining = new Map(state.worlds)
    const corrupt = (slot: number) => {
      this.lost.add(slot)
      return fail('workerProtocol', [], { slot })
    }
    for (const [slot, { image }] of images.entries()) {
      const edges = state.edges.filter((edge) => state.location.get(edge.from.id) === slot)
      if (!sameData(image.connections, edges) || !sameData(image.roots, images[0].image.roots))
        corrupt(slot)
      for (const row of image.worlds) {
        const id = row?.handle?.id
        const meta = remaining.get(id)
        if (
          !meta ||
          state.location.get(id) !== slot ||
          !sameData(row.handle, meta.handle) ||
          row.saved?.definition !== meta.definition ||
          row.saved.status !== meta.status ||
          !sameData(row.saved.clock, meta.clock.save()) ||
          row.saved.inbox?.length !== meta.pending.length
        )
          corrupt(slot)
        remaining.delete(id)
      }
    }
    for (const id of remaining.keys()) corrupt(state.location.get(id)!)
    this.reserve(images.reduce((n, i) => n + i.size, 0))
    for (const [slot, { image, size }] of images.entries()) {
      const lane = this.lanes[slot]
      lane.image = image
      lane.imageBytes = size
      lane.bytes = 0
      lane.log = []
    }
    this.lastImage = this.commit
    this.reserve()
    return images.map((r) => r.image)
  }
  begin(write: boolean, canSave: boolean, state: State) {
    this.checkpointDue =
      write &&
      canSave &&
      this.isolated.size === 0 &&
      (this.commit - this.lastImage >= this.limits.checkpointInterval ||
        this.lanes.some((l) => l.bytes > this.limits.journalBytes / 2))
        ? state
        : undefined
  }
  completeRead() {
    this.checkpointDue = undefined
    this.touched.clear()
  }
  async discard() {
    this.preventReuse()
    this.checkpointDue = undefined
    this.provisional = 0
    this.reserve()
    const touched = [...new Set([...this.touched, ...this.lost])]
    this.touched.clear()
    await settle(
      touched.map(async (slot) => {
        const lane = this.lanes[slot]
        lane.staged = []
        if (!this.isolated.has(slot) && (lane.dirty || this.lost.has(slot)))
          await this.rebuild(slot, this.lost.has(slot))
        lane.dirty = false
      }),
    )
  }
  async publish(signal?: AbortSignal, hostBytes = this.hostBytes) {
    if (signal?.aborted) throw cancelled()
    // The old host metadata remains public until every acknowledgement.
    const reservedHost = Math.max(this.hostBytes, hostBytes)
    let total = this.managed - this.provisional - this.hostBytes + reservedHost
    for (const lane of this.lanes) {
      const delta = lane.staged.reduce((n, r) => n + r.bytes, 0)
      total += delta
      checkSize(this.limits.journalBytes, lane.bytes + delta)
    }
    this.reserve(total - this.managed)
    this.provisional = 0
    // Decision point. Never observe cancellation after this line.
    const baseCommit = this.commit++
    this.touched.clear()
    const written: number[] = []
    for (const [slot, lane] of this.lanes.entries()) {
      if (lane.staged.length) written.push(slot)
      for (const entry of lane.staged) {
        lane.log.push(entry)
        lane.bytes += entry.bytes
      }
      lane.staged = []
      lane.dirty = false
    }
    try {
      await settle(
        this.slots
          .filter((slot) => !this.isolated.has(slot))
          .map(async (slot) => {
            try {
              const ack = await this.call(slot, { phase: 'finish', baseCommit, commit: this.commit })
              if (ack !== this.commit) fail('workerProtocol')
            } catch {
              await this.rebuild(slot, true)
            }
          }),
      )
      this.hostBytes = hostBytes
    } catch (error) {
      // The decision is irrevocable, but its metadata and outputs never became
      // public. No participant may serve an unpublished write as the old state.
      for (const slot of written) this.isolated.add(slot)
      throw error
    }
  }
  async close(policy = false) {
    const eligible =
      policy &&
      this.lease?.active &&
      !this.tainted &&
      !this.checkpointDue &&
      !this.isolated.size &&
      !this.touched.size &&
      !this.lost.size &&
      this.commit === this.lastPublished &&
      !this.queueBytes &&
      !this.provisional &&
      this.lanes.every((lane) => !lane.dirty && !lane.staged.length)
    this.checkpointDue = undefined
    let acknowledged = false
    let receipt: EngineFault | undefined
    try {
      if (!this.lease || this.lease.active) {
        const replies = await Promise.allSettled(
          this.slots.map((slot) => this.call(slot, { phase: 'release', baseCommit: this.commit })),
        )
        // call() checks phase and baseCommit; true proves that the remote
        // owner was disposed. One bad receipt retires the entire lease.
        const failed = replies.findIndex((reply) => reply.status !== 'fulfilled' || reply.value !== true)
        acknowledged = failed < 0
        if (policy && !acknowledged) {
          const reply = replies[failed]
          receipt = badReceipt(
            this.lease,
            failed,
            this.lastPublished,
            reply.status === 'rejected' ? asIssue(reply.reason) : issue('world.workerProtocol'),
          )
        }
      }
    } finally {
      for (const lane of this.lanes) {
        lane.log = []
        lane.staged = []
        lane.image = undefined
      }
      await releaseLease(this.lease, !!eligible && acknowledged, receipt)
    }
  }
}
