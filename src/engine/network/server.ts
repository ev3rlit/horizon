import { checkTree, freeze } from '../declarations.js'
import type { GamePlan, SimulationOptions } from '../composition/simulation.js'
import { id, type Ref, type EventValue } from '../composition/schema.js'
import { EngineFault, attempt, issue, type Result } from '../result.js'
import { deny, sameWrite, publicOutcome, type Actions } from './actions.js'
import type { Column } from './index.js'
import {
  writeSchema,
  messageSchema,
  type Receipt,
  type WriteRequest,
  type Packet,
  type Reply,
  type Declared,
} from './schema.js'

type Delivery = { command: WriteRequest; receipt: Receipt }
export type Peer = {
  epoch: number
  active: boolean
  cursor: number
  processed: number
  ack: number
  history: Map<number, Delivery>
  last: Map<string, Declared>
}
export const windowSize = 64
function encode(value: number, step: number | undefined) {
  if (!step) return value
  const units = value / step
  if (!Number.isFinite(units) || Math.abs(units) > Number.MAX_SAFE_INTEGER)
    throw new EngineFault(issue('network.precision'))
  const rounded = Math.round(units) * step
  return rounded === 0 ? 0 : rounded
}

/** The transport supplies the authenticated peer separately. No message can
 * choose a recipient, expand its audience or bootstrap from the game's IR. */
export function createHost(
  game: GamePlan,
  fields: ReadonlyMap<string, Column>,
  actions: Actions,
  session: string,
  options: SimulationOptions,
  saved?: { snapshot: unknown },
  peers = new Map<string, Peer>(),
) {
  id.parse(session)
  const run = saved ? game.restore(saved.snapshot, options) : game.create(options)
  const execution = actions.connect?.(run)
  const readers = [...fields.values()].map((column) => ({
    column,
    read: game.hasSample(column.field.signal)
      ? () => run.readSample(column.field.signal)
      : run.reader(column.field.signal),
  }))
  let closed = false,
    writing = false
  function available() {
    if (closed) deny('network.closed')
    if (writing) deny('network.busy')
  }
  function mutate<T>(run: () => T) {
    return attempt(() => {
      available()
      writing = true
      try {
        return run()
      } finally {
        writing = false
      }
    })
  }
  function connected(peer: string, stamp?: { session: string; epoch: number }): Peer {
    available()
    const p = peers.get(peer)
    if (!p?.active) return deny('network.disconnected')
    if (stamp && (stamp.session !== session || stamp.epoch !== p.epoch)) deny('network.epoch')
    return p
  }
  function publish(peer: string, p: Peer, after?: number): Packet {
    const cursor = p.cursor + 1,
      tick = run.tick
    const header = {
      version: 1 as const,
      peer,
      session,
      epoch: p.epoch,
      tick,
      cursor,
      processed: p.processed,
    }
    const delta = p.cursor > 0 && after === p.cursor
    const updates: Declared[] = [],
      next = new Map<string, Declared>()
    for (const { column, read } of readers) {
      const { name, audience, step, interval, linear, field } = column
      if (audience && !audience.has(peer)) continue
      const last = p.last.get(name)
      const writable = field.authority.kind === 'client' && field.authority.peer === peer
      // A processed command must reconcile predictions immediately, even
      // when its normal publication period has not yet elapsed.
      const sample = !last || tick - last.tick >= interval || (writable && p.ack !== p.processed)
      const row = sample ? { field: name, tick, value: encode(read(), step), linear, writable } : last
      next.set(name, row)
      if (!delta || !last || last.value !== row.value) updates.push(row)
    }
    const catalog = delta ? undefined : actions.list(peer)
    const packet: Packet = delta
      ? {
          ...header,
          kind: 'delta',
          base: after,
          fields: updates.map(({ field, value, tick }) => ({ field, value, tick })),
        }
      : { ...header, kind: 'snapshot', fields: updates, ...(catalog && { actions: catalog }) }
    p.last = next
    p.cursor = cursor
    p.ack = p.processed
    return freeze(packet)
  }
  function open(peer: string): Packet {
    available()
    id.parse(peer)
    const prior = peers.get(peer)
    if (!prior && peers.size >= 1024) deny('network.capacity')
    const state: Peer = {
      epoch: (prior?.epoch ?? 0) + 1,
      active: true,
      cursor: 0,
      processed: prior?.processed ?? 0,
      ack: 0,
      history: prior?.history ?? new Map(),
      last: new Map(),
    }
    const initial = publish(peer, state)
    peers.set(peer, state)
    return initial
  }
  function disconnect(p: Peer) {
    p.active = false
    p.last.clear()
  }
  function fieldInput(peer: string, name: string) {
    const binding = fields.get(name)?.field
    if (!binding || binding.authority.kind !== 'client' || binding.authority.peer !== peer)
      return deny('network.authority')
    return { event: binding.authority.event, entity: binding.signal.entity }
  }
  function authorize(peer: string, command: WriteRequest) {
    return command.kind === 'act'
      ? { kind: 'act' as const, id: command.id, codes: actions.authorize(peer, command) }
      : { kind: 'command' as const, ...fieldInput(peer, command.field) }
  }
  function past(p: Peer, command: WriteRequest, sending: boolean) {
    if (command.sequence > p.processed) return deny('network.unprocessed')
    const previous = p.history.get(command.sequence)
    if (!previous) return deny('network.expired')
    if (previous.command.session !== command.session || previous.command.epoch !== command.epoch)
      deny(sending ? 'network.expired' : 'network.conflict')
    if (!sameWrite(previous.command, command)) deny('network.conflict')
    return previous.receipt
  }
  function apply(peer: string, command: WriteRequest): Receipt {
    const p = connected(peer, command)
    const route = authorize(peer, command)
    const { sequence } = command
    if (sequence <= p.processed) return past(p, command, true)
    if (sequence !== p.processed + 1) deny('network.order')
    writing = true
    try {
      const result =
        route.kind === 'act'
          ? publicOutcome(execution!.act(route.id, command.value), route.codes)
          : publicOutcome(run.trySend(route.event, command.value, route.entity))
      const receipt: Receipt = freeze({
        kind: 'receipt',
        version: 1,
        peer,
        epoch: p.epoch,
        session,
        sequence,
        tick: run.tick,
        result,
      })
      p.processed = sequence
      p.history.set(sequence, { command, receipt })
      p.history.delete(sequence - windowSize)
      return receipt
    } finally {
      writing = false
    }
  }
  function exchange(peer: string, input: unknown): Result<Reply> {
    return attempt<Reply>(
      () => {
        checkTree(input)
        const message = messageSchema.parse(input)
        if (message.kind === 'join') return open(peer)
        if (message.kind === 'command' || message.kind === 'act') return apply(peer, message)
        const p = connected(peer, message)
        if (message.kind === 'poll') return publish(peer, p, message.after)
        if (message.kind === 'confirm') {
          // The envelope belongs to the current connection. The receipt
          // belongs to the exact write in its original connection.
          authorize(peer, message.request)
          const receipt = past(p, message.request, false)
          return freeze({
            kind: 'confirmation' as const,
            version: 1 as const,
            peer,
            session,
            epoch: p.epoch,
            receipt,
          })
        }
        disconnect(p)
        return freeze({ kind: 'left' as const, version: 1 as const, session, epoch: p.epoch, peer })
      },
      'runtime',
      'network.exchange',
    )
  }
  return Object.freeze({
    session,
    exchange,
    snapshot() {
      available()
      return run.snapshot()
    },
    get tick() {
      return run.tick
    },
    advanceToTick(tick: number) {
      return mutate(() => {
        run.advanceToTick(tick)
        return run.tick
      })
    },
    advanceTo(t: number) {
      return mutate(() => {
        run.advanceTo(t)
        return run.time
      })
    },
    read(signal: Ref) {
      if (closed) deny('network.closed')
      return game.hasSample(signal) ? run.readSample(signal) : run.read(signal)
    },
    send(event: string, value: EventValue = 1, entity?: string) {
      return mutate(() => run.send(event, value, entity))
    },
    join: (peer: string) => attempt(() => open(peer)),
    leave: (peer: string) =>
      attempt(() => {
        disconnect(connected(peer))
        return true
      }),
    frame: (peer: string, after?: number) => attempt(() => publish(peer, connected(peer), after)),
    receive: (peer: string, input: unknown) =>
      attempt(() => {
        checkTree(input)
        return apply(peer, writeSchema.parse(input))
      }),
    dispose() {
      if (closed) return
      available()
      closed = true
      peers.clear()
      run.dispose()
    },
  })
}
