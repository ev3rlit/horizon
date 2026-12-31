import * as z from 'zod'
import { freeze } from '../declarations.js'
import {
  EngineFault,
  asIssue,
  errorSchema,
  attempt,
  issue,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { maxBatch, message, readBatch, type EventBatch, type EventMessage } from './batch.js'
import { eventPages } from './event-pages.js'
import { outputSchema, type Output } from './events.js'
import { captureValue, checkValue, type Fields } from './fields.js'
import { busy } from './input.js'
import { id, type EventValue } from './schema.js'
import type { EntityHandle } from './structure.js'

const entry = z
  .strictObject({
    event: id,
    entity: id.optional(),
    outputs: z.array(outputSchema).readonly(),
    error: errorSchema.optional(),
  })
  .readonly()
export const deliveryReportSchema = z
  .strictObject({
    items: z.array(entry).max(maxBatch).readonly(),
    remaining: z.int().min(0).max(maxBatch),
    cancelled: errorSchema.optional(),
  })
  .readonly()
export type Delivery = z.infer<typeof entry>
export type DeliveryReport = z.infer<typeof deliveryReportSchema>
export interface DrainOptions {
  onError?: 'stop' | 'continue'
  signal?: AbortSignal
  /** A host may spread the work over frames without splitting one command. */
  maxItems?: number
}
export interface EventBuffer {
  readonly capacity: number
  readonly size: number
  push(event: string, value?: EventValue, entity?: string | EntityHandle): Result<number>
  append(batch: unknown): Result<number>
  pending(): Result<EventBatch>
  drain(options?: DrainOptions): Result<DeliveryReport>
  clear(): Result<number>
  stats(): Readonly<{ activePages: number; reservedBytes: number }>
}

type Target = string | EntityHandle
export type Sent = { revision: number; outputs?: readonly Output[] }
type Port = {
  idle(): number
  halted(): boolean
  resolve(event: string, entity?: Target, path?: SourcePath): { target?: EntityHandle; fields: Fields }
  send(
    event: string,
    value: EventValue,
    target: EntityHandle | undefined,
    capture: Sent,
  ): readonly Output[]
}
// All queues on a branch share one revocable reference. A retained empty queue
// must not retain a disposed simulation or a branch abandoned by rollback.
export type BufferOwner = { current?: Port }

function reject(code: string, context: Record<string, number> = {}): never {
  throw new EngineFault(issue(code, { kind: 'rejection', context: { ...context, committed: false } }))
}
function cancellation(consumed: number) {
  return issue('buffer.cancelled', {
    kind: 'cancelled',
    context: { consumed, ...(!consumed && { committed: false }) },
  })
}

const none: readonly Output[] = Object.freeze([])
type BoundBatch = { revision: number; routes: ReturnType<Port['resolve']>[] }
export function eventBuffer(owner: BufferOwner, capacity: number): EventBuffer {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > maxBatch)
    reject('buffer.capacity', { limit: maxBatch })
  const pages = eventPages(capacity)
  const links = new WeakMap<EventBatch, BoundBatch>()
  let locked = false
  function room(count: number) {
    if (pages.size + count > capacity)
      reject('buffer.full', { size: pages.size, capacity, requested: count })
  }
  function access<T>(use: (port: Port, revision: number) => T) {
    return attempt(() => {
      if (locked) busy()
      const port = owner.current
      if (!port)
        throw new EngineFault(
          issue('buffer.detached', { kind: 'cancelled', context: { committed: false } }),
        )
      const revision = port.idle()
      locked = true
      try {
        return use(port, revision)
      } finally {
        locked = false
      }
    })
  }
  return Object.freeze<EventBuffer>({
    capacity,
    get size() {
      return pages.size
    },
    stats: pages.stats,
    push(event, value = 1, entity) {
      return access((port, revision) => {
        room(1)
        const { target, fields } = port.resolve(event, entity)
        const input = captureValue(fields, value, event, target?.id)
        pages.put(event, fields, input, target, revision)
        return pages.size
      })
    },
    append(source) {
      return access((port, revision) => {
        const ir = readBatch(source)
        const { items } = ir
        room(items.length)
        // All links and arguments must be valid before the first row is appended.
        let linked = links.get(ir)
        if (!linked || linked.revision !== revision) {
          const routes = items.map(({ event, value, entity }, i) => {
            const path = ['items', i]
            const route = port.resolve(event, entity, path)
            checkValue(route.fields, value, event, entity, path)
            return route
          })
          linked = { revision, routes }
          if (ir === source) links.set(ir, linked)
        }
        for (let i = 0; i < items.length; i++) {
          const { event, value = 1 } = items[i]
          const { target, fields } = linked.routes[i]
          pages.put(event, fields, value, target, revision)
        }
        return pages.size
      })
    },
    pending() {
      return access((port, revision) => {
        const items: EventMessage[] = []
        for (let i = 0; i < pages.size; i++) {
          const row = pages.read(i)
          if (revision !== row.revision) {
            // Exporting an old handle as a plain name must never retarget it.
            const path = ['items', i]
            const { fields } = port.resolve(row.event, row.target, path)
            checkValue(fields, row.value, row.event, row.target?.id, path)
          }
          items.push(message(row.event, row.value, row.target?.id))
        }
        return freeze({ kind: 'batch' as const, version: 1 as const, items })
      })
    },
    drain(options = {}) {
      return access((port) => {
        const { onError = 'stop', signal, maxItems = maxBatch } = options
        if (onError !== 'stop' && onError !== 'continue') reject('buffer.policy')
        if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > maxBatch)
          reject('buffer.limit', { limit: maxBatch })
        if (signal?.aborted) throw new EngineFault(cancellation(0))
        const items: Delivery[] = []
        while (pages.size && items.length < maxItems) {
          if (signal?.aborted)
            return freeze({ items, remaining: pages.size, cancelled: cancellation(items.length) })
          const { event, value, target, revision } = pages.read(0)
          const capture: Sent = { revision }
          let error: EngineIssue | undefined
          let outputs: readonly Output[]
          // A rejected input has been tried. Only the untouched suffix is retryable.
          pages.consume()
          try {
            outputs = port.send(event, value, target, capture)
          } catch (e) {
            error = asIssue(e)
            outputs = capture.outputs ?? none
          }
          const item = target ? { event, entity: target.id, outputs } : { event, outputs }
          items.push(Object.freeze(error ? { ...item, error } : item))
          // Effect delivery can mask the top-level kind of a fatal failure.
          if (error && (onError === 'stop' || port.halted())) break
        }
        return Object.freeze({ items: Object.freeze(items), remaining: pages.size })
      })
    },
    clear() {
      return attempt(() => {
        if (locked) busy()
        const count = pages.size
        while (pages.size) pages.consume()
        return count
      })
    },
  })
}
