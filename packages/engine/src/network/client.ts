import { checkTree, freeze } from '../declarations.js'
import { keyOf, ticks } from '../composition/plan.js'
import { id, type Ref, type Seconds, type EventValue } from '../composition/schema.js'
import { EngineFault, attempt, issue } from '../result.js'
import { acceptsArgument, parameterFault } from '../domains/parameters.js'
import {
  packetSchema,
  commandSchema,
  actionSchema,
  writeSchema,
  type WriteRequest,
  type GrantedAction,
  type Declared,
  type Message,
} from './schema.js'

export type Correction = { field: string; predicted: number; actual: number }
type Pending = { command: WriteRequest; prediction?: number }
type Point = { tick: number; value: number }
type Field = Declared & { previous?: Point }
function reject(code: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection' }))
}
/** Clients start empty and receive only their projection. They do not need
 * the authoritative graph, other clients' capabilities, or a renderer. */
export function replica(peer: string) {
  id.parse(peer)
  let online = false
  let session: string | undefined,
    epoch = 0,
    cursor = 0,
    tick = 0,
    processed = 0
  let values = new Map<string, Field>()
  let actions = new Map<string, GrantedAction>()
  const pending = new Map<number, Pending>()
  const identity = () => {
    if (!online || !session) reject('network.disconnected')
    return { version: 1 as const, session, epoch }
  }
  function accept(input: unknown) {
    return attempt(
      () => {
        checkTree(input)
        const packet = packetSchema.parse(input)
        const corrections: Correction[] = []
        if (peer !== packet.peer) reject('network.recipient')
        if (session && packet.session !== session) reject('network.session')
        if (epoch > packet.epoch) reject('network.epoch')
        const joining = packet.epoch > epoch
        if (!joining && !online) reject('network.disconnected')
        if (!joining && packet.cursor <= cursor) return { applied: false, corrections }
        if (
          packet.kind === 'delta' &&
          (joining || packet.base !== cursor || packet.cursor !== cursor + 1)
        )
          reject('network.baseline')
        if (packet.tick < tick || packet.processed < processed) reject('network.order')
        const next = packet.kind === 'snapshot' ? new Map<string, Field>() : new Map(values)
        const seen = new Set<string>()
        for (const field of packet.fields) {
          if (seen.has(field.field) || field.tick > packet.tick) reject('network.field')
          seen.add(field.field)
          const last = joining ? undefined : values.get(field.field)
          if (last && field.tick < last.tick) reject('network.order')
          const item: Field =
            'writable' in field ? field : last ? { ...last, ...field } : reject('network.field')
          if (last && field.tick > last.tick) item.previous = { tick: last.tick, value: last.value }
          next.set(field.field, item)
        }
        const catalog = packet.kind === 'snapshot' ? new Map<string, GrantedAction>() : actions
        if (packet.kind === 'snapshot')
          for (const item of packet.actions ?? []) {
            if (catalog.has(item.id) || parameterFault(item.input)) reject('network.action')
            catalog.set(item.id, freeze(item))
          }
        // No observable state changes until every field and sequence guard passes.
        const predictions = new Map<string, number>()
        for (const [sequence, { command, prediction }] of pending) {
          if (!joining && sequence > packet.processed) continue
          if (command.kind === 'command' && prediction !== undefined)
            predictions.set(command.field, prediction)
          pending.delete(sequence)
        }
        for (const [field, predicted] of predictions) {
          const actual = next.get(field)?.value
          if (actual !== undefined && actual !== predicted)
            corrections.push({ field, predicted, actual })
        }
        values = next
        actions = catalog
        online = true
        session = packet.session
        epoch = packet.epoch
        cursor = packet.cursor
        tick = packet.tick
        processed = packet.processed
        return freeze({ applied: true, corrections })
      },
      'validation',
      'network.packet',
    )
  }
  function header() {
    if (pending.size >= 64) reject('network.backpressure')
    return { ...identity(), sequence: processed + pending.size + 1 }
  }
  function act(id: string, value?: EventValue) {
    return attempt(() => {
      const action = actions.get(id)
      if (!action) reject('network.authority')
      if (!acceptsArgument(action.input, value)) reject('network.argument')
      const request = freeze(
        actionSchema.parse({ ...header(), kind: 'act', id, ...(value !== undefined && { value }) }),
      )
      pending.set(request.sequence, { command: request })
      return request
    })
  }
  function command(signal: Ref, value: number, prediction?: number) {
    return attempt(() => {
      const field = keyOf(signal)
      if (!values.get(field)?.writable) reject('network.authority')
      if (prediction !== undefined && !Number.isFinite(prediction)) reject('network.prediction')
      const request = freeze(commandSchema.parse({ ...header(), kind: 'command', field, value }))
      pending.set(request.sequence, { command: request, prediction })
      return request
    })
  }
  return Object.freeze({
    id: peer,
    accept,
    command,
    act,
    actions: () => Object.freeze([...actions.values()]),
    get online() {
      return online
    },
    disconnect() {
      online = false
      values.clear()
      actions.clear()
      pending.clear()
    },
    get epoch() {
      return epoch
    },
    get cursor() {
      return cursor
    },
    get tick() {
      return tick
    },
    get processed() {
      return processed
    },
    get session() {
      return session
    },
    pending: () => [...pending.values()].map((item) => item.command),
    confirm: (request: WriteRequest) => {
      const stamp = identity()
      checkTree(request)
      return freeze({ ...stamp, kind: 'confirm' as const, request: writeSchema.parse(request) })
    },
    poll: (full = false): Message => ({ ...identity(), kind: 'poll', ...(!full && { after: cursor }) }),
    leave: (): Message => ({ ...identity(), kind: 'leave' }),
    authoritative: (signal: Ref) => values.get(keyOf(signal))?.value,
    read(signal: Ref) {
      const field = keyOf(signal)
      let value = values.get(field)?.value
      for (const pendingItem of pending.values())
        if (
          pendingItem.command.kind === 'command' &&
          pendingItem.command.field === field &&
          pendingItem.prediction !== undefined
        )
          value = pendingItem.prediction
      return value
    },
    sample(signal: Ref, at: Seconds) {
      const item = values.get(keyOf(signal))
      if (!item) return
      const previous = item.previous
      if (!item.linear || !previous) return item.value
      const progress = Math.min(
        1,
        Math.max(0, (ticks(at) - previous.tick) / (item.tick - previous.tick)),
      )
      return (1 - progress) * previous.value + progress * item.value
    },
  })
}
export type Replica = ReturnType<typeof replica>
