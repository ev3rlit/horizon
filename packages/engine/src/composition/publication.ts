import * as z from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { attempt, EngineFault, issue, asIssue, type EngineIssue, type Result } from '../result.js'
import { outputSchema, effectChangeSchema, type EffectChange, type Output } from './events.js'

const deliveryPolicy = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('once') }),
  z.strictObject({ kind: z.literal('idempotent'), capacity: z.int().min(1).max(65536) }),
])
export const publisherSchema = z.strictObject({ stream: id, policy: deliveryPolicy })
export type PublisherSpec = z.infer<typeof publisherSchema>
const header = {
  version: z.literal(1),
  stream: id,
  batch: z.int().positive(),
  index: z.int().nonnegative(),
  key: z.string(),
  tick: z.int().nonnegative(),
  revision: z.int().positive(),
}
export const publicationSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ ...header, kind: z.literal('effect'), data: effectChangeSchema.readonly() }),
    z.strictObject({ ...header, kind: z.literal('output'), data: outputSchema.readonly() }),
  ])
  .readonly()
export type Publication = z.infer<typeof publicationSchema>
export interface Publisher {
  readonly spec: Readonly<PublisherSpec>
  pending(): readonly Publication[]
  retry(key: string): Result<Publication>
  discard(key: string): Result<Publication>
}

type Publish = (
  tick: number,
  revision: number,
  changes: readonly EffectChange[],
  outputs: readonly Output[],
  failed: (error: EngineIssue, item: EffectChange | Output) => void,
) => void
// Only a live host binding can issue keys. The declaration and the public
// retry handle have no API for forging new committed events.
const bindings = new WeakMap<Publisher, Publish>()

/** Deliver committed outputs and effect changes to a receiver, with retry by key. One sink per
 * receiver. A unique stream identifies its incarnation. The receiver synchronously acknowledges
 * the publication, or returns an issue. An idempotent receiver must deduplicate by key, even if
 * the acknowledgement of an earlier successful write was lost. */
export function publisher(
  spec: PublisherSpec,
  receive: (entry: Publication) => Result<null>,
): Publisher {
  checkTree(spec)
  const config = freeze(publisherSchema.parse(spec))
  const { stream, policy } = config
  const pending = new Map<string, Publication>()
  let batch = 0
  let busy = false
  function deliver(entry: Publication) {
    // A second simulation may publish to this stream from inside a receiver.
    // Its state is already committed. Apply the same retry policy and preserve
    // the outer lock instead of dropping the nested key.
    const nested = busy
    busy = true
    try {
      if (nested) throw new EngineFault(issue('delivery.busy', { kind: 'rejection', phase: 'effect' }))
      const result = receive(entry)
      if (result?.ok === false) throw new EngineFault(result.error)
      if (result?.ok !== true || result.value !== null)
        throw new EngineFault(issue('delivery.ack', { phase: 'effect' }))
      pending.delete(entry.key)
    } catch (error) {
      const { key } = entry
      const retryable =
        policy.kind === 'idempotent' && (pending.has(key) || pending.size < policy.capacity)
      if (retryable) pending.set(key, entry)
      throw new EngineFault(
        issue('delivery.receiver', {
          phase: 'effect',
          context: {
            committed: true,
            key,
            stream,
            batch: entry.batch,
            index: entry.index,
            retryable,
            ...(policy.kind === 'idempotent' && !retryable && { full: true }),
          },
          cause: asIssue(error, 'effect', 'delivery.callback'),
        }),
      )
    } finally {
      busy = nested
    }
    return entry
  }
  function take(key: string, again: boolean) {
    return attempt(
      () => {
        if (busy) throw new EngineFault(issue('delivery.busy', { kind: 'rejection', phase: 'effect' }))
        const entry = pending.get(key)
        if (!entry)
          throw new EngineFault(issue('delivery.missing', { kind: 'rejection', phase: 'effect' }))
        if (again) return deliver(entry)
        pending.delete(key)
        return entry
      },
      'effect',
      'delivery.receiver',
    )
  }
  const port = Object.freeze<Publisher>({
    spec: config,
    pending: () => Object.freeze([...pending.values()]),
    retry: (key) => take(key, true),
    discard: (key) => take(key, false),
  })
  bindings.set(port, (tick, revision, changes, outputs, failed) => {
    const current = ++batch
    let index = 0
    function publish(event: { kind: 'effect'; data: EffectChange } | { kind: 'output'; data: Output }) {
      const key = stream + '.' + current + '.' + index
      const entry = freeze({
        version: 1 as const,
        stream,
        key,
        batch: current,
        index: index++,
        tick,
        revision,
        ...event,
      })
      try {
        deliver(entry)
      } catch (error) {
        failed(asIssue(error, 'effect', 'delivery.receiver'), event.data)
      }
    }
    for (const data of changes) publish({ kind: 'effect', data })
    for (const data of outputs) publish({ kind: 'output', data })
  })
  return port
}

export function bindPublishers(ports: readonly Publisher[]): Publish {
  const streams = new Set<string>()
  const sinks = ports.map((port, i) => {
    const sink = bindings.get(port)
    if (!sink || streams.has(port.spec.stream))
      throw new EngineFault(
        issue('delivery.binding', {
          phase: 'validation',
          path: ['publishers', i],
          context: { committed: false },
        }),
      )
    streams.add(port.spec.stream)
    return sink
  })
  return (tick, revision, changes, outputs, failed) => {
    for (const sink of sinks) sink(tick, revision, changes, outputs, failed)
  }
}
