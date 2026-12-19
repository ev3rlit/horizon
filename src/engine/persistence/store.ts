import { z } from 'zod'
import { err, ok, issue, type Result } from '../result.js'

type MaybeAsync<T> = T | Promise<T>
export const entrySchema = z.strictObject({ revision: z.int().positive(), text: z.string() })
export type Entry = Readonly<z.infer<typeof entrySchema>>
/** Compare the slot revision and replace the entire value in a single
 * transaction. Revision zero denotes absence. No adapter retries a write. */
export interface SaveStore {
  read(key: string, signal?: AbortSignal): MaybeAsync<Result<Entry | null>>
  write(key: string, expected: number, text: string, signal?: AbortSignal): MaybeAsync<Result<number>>
}
export const cancelled = () => err(issue('save.cancelled', { kind: 'cancelled', phase: 'effect' }))
export const conflict = (expected: number) =>
  err(
    issue('save.conflict', {
      kind: 'rejection',
      phase: 'effect',
      context: { expected, committed: false },
    }),
  )

export function memoryStore(): SaveStore {
  const slots = new Map<string, Entry>()
  return {
    read: (key, signal) => (signal?.aborted ? cancelled() : ok(slots.get(key) ?? null)),
    write(key, expected, text, signal) {
      if (signal?.aborted) return cancelled()
      if ((slots.get(key)?.revision ?? 0) !== expected) return conflict(expected)
      const revision = expected + 1
      slots.set(key, Object.freeze({ revision, text }))
      return ok(revision)
    },
  }
}
