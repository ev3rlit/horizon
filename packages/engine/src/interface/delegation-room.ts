import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, err, issue, ok, resultSchema, type Result } from '../result.js'
import { entrySchema, type SaveStore } from '../persistence/store.js'
import { roomData, slotSchema, type RoomState } from '../network/room-state.js'
import type { NetworkPlan, Room } from '../network/index.js'
import { actionSchema, receiptSchema } from '../network/schema.js'
import { createDelegationHost } from './delegation.js'
import type { DelegationHost, DelegationPolicy, DelegationSnapshot } from './delegation-types.js'

const positive = z.int().positive()
const readResult = resultSchema(entrySchema.nullable())
const writeResult = resultSchema(positive)
const delivery = z.strictObject({
  request: z.string().min(1),
  approval: positive,
  generation: positive,
  commit: positive,
  sequence: positive,
  cost: z.record(z.string(), z.int().nonnegative()),
})
type Delivery = z.infer<typeof delivery>
type Charge = Pick<Delivery, 'commit' | 'sequence' | 'cost'>
const envelope = z.strictObject({
  kind: z.literal('everlight.delegationRoom'),
  version: z.literal(1),
  slot: slotSchema,
  revision: positive,
  generation: positive,
  lineage: z.string().min(1),
  tick: z.int().nonnegative(),
  deliveries: z.array(delivery),
  room: z.unknown(),
  delegation: z.unknown(),
})
export type DelegationArchive = Omit<z.infer<typeof envelope>, 'room' | 'delegation'> & {
  room: RoomState
  delegation: DelegationSnapshot
}
export type DelegationRoomOptions = {
  network: NetworkPlan
  store: SaveStore
  slot: string
  seed?: number
  /** Bind trusted authority and inspection to the private candidate room. */
  policy(room: Pick<Room, 'tick' | 'read'>): DelegationPolicy
  /** Measure the actual resource delta around one Network command, independent of its approval ledger. */
  debit(before: RoomState['snapshot'], after: RoomState['snapshot']): Record<string, number>
  /** Check domain invariants on the same candidate, before publication and on recovery. */
  verify?(room: Pick<Room, 'tick' | 'read'>, ledger: DelegationSnapshot): boolean
}
export type DelegationRoom = {
  readonly generation: number
  /** Read the committed owner archive only while this handle still owns the slot. */
  read(): Promise<Result<DelegationArchive>>
  /** Run trusted owner work in order. Never retain the private handles or publish external effects in this callback. */
  transact<T>(
    generation: number,
    run: (host: DelegationHost, room: Room) => T | Promise<T>,
  ): Promise<Result<T>>
  /** Stop accepting work and drain already queued operations. */
  close(): Promise<void>
}

const closed = () => err(issue('interface.closed', { kind: 'rejection' }))
const stale = () => err(issue('interface.stale', { kind: 'rejection' }))
const invalid = () => err(issue('interface.invalidArchive', { phase: 'validation' }))
const storage = () => err(issue('interface.storage', { phase: 'effect' }))

// Each newly executed command must belong to exactly one order. Compare the
// original envelope, not just the sequence (which is local to the peer).
function linked(
  host: DelegationHost,
  room: RoomState,
  actor: string,
  deliveries: Delivery[],
  staged?: Charge[],
) {
  const peer = room.history.find((h) => h.peer === actor)
  if (
    room.history.some((h) => h.peer !== actor) ||
    (peer?.processed ?? 0) !== deliveries.length + (staged?.length ?? 0)
  )
    return false
  const { orders, generation } = host.read()
  const byId = new Map(orders.map((o) => [o.id, o]))
  const used = new Set<string>()
  for (const charge of staged ?? []) {
    const order = orders.find(
      (o) => actionSchema.safeParse(o.evidence?.message).data?.sequence === charge.sequence,
    )
    if (!order || order.generation !== generation) return false
    deliveries.push({
      ...charge,
      request: order.id,
      approval: order.review.approval,
      generation: order.generation,
    })
  }
  for (const [i, entry] of deliveries.entries()) {
    const order = byId.get(entry.request)
    if (
      !order ||
      used.has(entry.request) ||
      entry.sequence !== i + 1 ||
      entry.approval !== order.review.approval ||
      entry.generation !== order.generation ||
      entry.commit <= (deliveries[i - 1]?.commit ?? 0) ||
      entry.commit > room.revision
    )
      return false
    used.add(entry.request)
    if (order.status === 'unknown') {
      if (staged?.some((c) => c.sequence === entry.sequence)) return false
      continue
    }
    const evidence = order.evidence
    if (!evidence || evidence.commit !== entry.commit || !sameData(evidence.cost, entry.cost))
      return false
    const { selected } = order.review
    const parsed = actionSchema.safeParse(evidence.message)
    const message = parsed.data
    const receipt = receiptSchema.safeParse(evidence.receipt).data
    const committed = receipt && (receipt.result.ok || receipt.result.error.context.committed)
    const found = peer?.deliveries.find((d) => d.command.sequence === message?.sequence)
    const expired = peer && message && message.sequence <= peer.processed - peer.deliveries.length
    if (
      !message ||
      !receipt ||
      receipt.peer !== actor ||
      receipt.session !== message.session ||
      receipt.epoch !== message.epoch ||
      receipt.sequence !== message.sequence ||
      receipt.tick !== evidence.atUs ||
      committed !== (evidence.status === 'applied') ||
      evidence.peer !== actor ||
      message.id !== selected.action ||
      message.value !== selected.value ||
      evidence.atUs > room.snapshot.tick ||
      message.sequence !== entry.sequence ||
      (!found && !(expired && order.status !== 'pending')) ||
      (found &&
        (!sameData(message, found.command) ||
          !sameData(evidence.receipt, found.receipt) ||
          evidence.atUs !== found.receipt.tick))
    ) {
      if (!staged && order.status === 'pending' && host.unknown(order.id)) continue
      return false
    }
  }
  return orders.every((o) => !o.evidence || used.has(o.id))
}

/** Store a Network v1 room and its delegation ledger with one conditional write.
 * This handle belongs only to the trusted owner. Resume claims a new generation. */
export async function openDelegationRoom(
  { network, store, slot, policy, seed, verify, debit }: DelegationRoomOptions,
  resume = false,
): Promise<Result<DelegationRoom>> {
  if (!slotSchema.safeParse(slot).success) return invalid()
  const key = 'interface/rooms/' + slot
  let revision = 0
  let previous: z.infer<typeof envelope> | undefined
  let saved: RoomState | undefined
  let room: Room | undefined
  const load = async () => {
    const result = await store.read(key)
    checkTree(result)
    const read = readResult.parse(result)
    if (!read.ok) throw new EngineFault(read.error)
    return read.value
  }
  try {
    if (resume) {
      const entry = await load()
      if (!entry) return err(issue('save.missing', { kind: 'rejection' }))
      revision = entry.revision
      try {
        previous = envelope.parse(JSON.parse(entry.text))
        saved = roomData(previous.room)
        if (
          previous.slot !== slot ||
          previous.revision !== revision ||
          previous.tick !== saved.snapshot.tick ||
          !previous.delegation ||
          saved.slot !== slot
        )
          return invalid()
      } catch {
        return invalid()
      }
    }

    // Network writes only stage snapshots on this handle. No inner save can
    // become visible without the matching outer grant revision.
    // This owner admits a single actor. Record the debit at the Network
    // write boundary, before the grant supplies its own cost and order ID.
    const staged: Charge[] = []
    let prior = saved
    const staging = network.rooms({
      read: () => ok(saved ? { revision: saved.revision, text: JSON.stringify(saved) } : null),
      write: (_, expected, text) => {
        const next = roomData(JSON.parse(text))
        const sequence = next.history[0]?.processed ?? 0
        if (prior && sequence > (prior.history[0]?.processed ?? 0)) {
          const cost = debit(prior.snapshot, next.snapshot)
          checkTree(cost)
          staged.push({ sequence, commit: next.revision, cost: structuredClone(cost) })
        }
        prior = next
        return ok(expected + 1)
      },
    })
    const opened = resume ? await staging.resume(slot) : await staging.create(slot, { seed })
    if (!opened.ok) return invalid()
    room = opened.value
    const candidate = room
    const rules = policy(candidate)
    const host = createDelegationHost(rules, previous?.delegation)
    const generation = host.read().generation
    let deliveries = previous?.deliveries ?? []
    if (
      generation !== (previous?.generation ?? 0) + 1 ||
      (previous && previous.lineage !== rules.lineage) ||
      !linked(host, saved ?? candidate.archive(), rules.actor, deliveries)
    )
      return invalid()

    async function persist(): Promise<Result<DelegationArchive>> {
      const next: DelegationArchive = freeze({
        kind: 'everlight.delegationRoom',
        version: 1,
        slot,
        generation,
        deliveries,
        lineage: rules.lineage,
        tick: candidate.tick,
        revision: revision + 1,
        room: candidate.archive(),
        delegation: host.read(),
      })
      if (verify && !verify(candidate, next.delegation)) return invalid()
      try {
        const result = await store.write(key, revision, JSON.stringify(next))
        checkTree(result)
        const written = writeResult.parse(result)
        if (!written.ok) return written.error.code === 'save.conflict' ? stale() : storage()
        if (written.value !== next.revision) return storage()
        revision = written.value
        return ok(next)
      } catch {
        return storage()
      }
    }
    const first = await persist()
    if (!first.ok) return first
    let published = first.value
    let tail = Promise.resolve()
    let accepting = true,
      fenced = false
    function enqueue<T>(job: () => Promise<Result<T>>): Promise<Result<T>> {
      if (!accepting) return Promise.resolve(closed())
      const pending = tail.then(async (): Promise<Result<T>> => {
        if (fenced) return closed()
        try {
          const entry = await load()
          const result = entry?.revision === revision ? await job() : stale()
          if (result.ok) return result
          fenced = true
          return result
        } catch {
          fenced = true
          return storage()
        } finally {
          if (fenced) await candidate.close()
        }
      })
      tail = pending.then(() => {})
      return pending
    }
    const handle: DelegationRoom = {
      generation,
      read: () => enqueue(async () => ok(published)),
      transact<T>(basis: number, run: (host: DelegationHost, room: Room) => T | Promise<T>) {
        if (basis !== generation) return Promise.resolve(stale())
        return enqueue<T>(async () => {
          const value = await run(host, candidate)
          const state = candidate.archive()
          deliveries = published.deliveries.slice()
          if (candidate.error || !linked(host, state, rules.actor, deliveries, staged)) return invalid()
          staged.length = 0
          if (state !== published.room || !sameData(host.read(), published.delegation)) {
            const written = await persist()
            if (!written.ok) return written
            published = written.value
          }
          return ok(value)
        })
      },
      async close() {
        accepting = false
        await tail
        if (!fenced) await candidate.close()
      },
    }
    room = undefined
    return ok(Object.freeze(handle))
  } catch {
    return room ? invalid() : storage()
  } finally {
    await room?.close()
  }
}
