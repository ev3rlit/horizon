import * as z from 'zod'
import { checkTree, freeze } from '../declarations.js'
import type { Part } from './dsl.js'
import { withParts, type ResultPart } from './parts.js'
import { inputSchema, timeUnit, type EventValue, type GameInput, type Seconds } from './schema.js'

export const maxBatch = 4096
const item = inputSchema.omit({ at: true })
export const eventBatchSchema = z.strictObject({
  kind: z.literal('batch'),
  version: z.literal(1),
  items: z.array(item).max(maxBatch),
})
export type EventMessage = z.infer<typeof item>
export type EventBatch = z.infer<typeof eventBatchSchema>
type BatchPart = Part<EventBatch | EventMessage>
// Only batches detached and frozen here are safe to link once. A JSON
// document supplied by an editor can change between two submissions.
const verified = new WeakSet<EventBatch>()
/** One event for batch, without a time. */
export function message(event: string, value: EventValue = 1, entity?: string): EventMessage {
  return entity === undefined ? { event, value } : { event, value, entity }
}

/** Group events so that the host submits them as one input. Composition is associative. Nested
 * groups never introduce a transaction or a clock. */
export function batch(...parts: BatchPart[]): EventBatch {
  const single = parts[0]
  if (parts.length === 1 && verified.has(single as EventBatch)) return single as EventBatch
  checkTree(parts)
  const items: EventMessage[] = []
  for (const part of parts.flat()) {
    if ('kind' in part) items.push(...eventBatchSchema.parse(part).items)
    else items.push(item.parse(part))
  }
  if (items.length > maxBatch) eventBatchSchema.shape.items.parse(items)
  const ir = freeze<EventBatch>({ kind: 'batch', version: 1, items })
  verified.add(ir)
  return ir
}

/** Schedule several events at the same absolute time. Schedules ordinary replay inputs. The clock
 * still owns timer order and notification coalescing at a tick. */
export function cues(at: Seconds, ...parts: BatchPart[]): GameInput[] {
  timeUnit.parse(at)
  return batch(...parts).items.map((input) => ({ ...input, at }))
}

/** Like batch, but accepts Result parts and returns errors as data. */
export const batchResult = (...parts: ResultPart<EventMessage | EventBatch>[]) =>
  withParts(parts, (items) => batch(items))

export function readBatch(source: unknown) {
  if (verified.has(source as EventBatch)) return source as EventBatch
  checkTree(source)
  return eventBatchSchema.parse(source)
}
