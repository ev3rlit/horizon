/** Canonical immutable data shared by declarations, receipts and edits. @module */
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

/** Take a detached finite JSON value without calling getters or serialization hooks. */
export function snapshot<T>(input: T): T {
  const ancestors = new Set<object>()
  function visit(value: unknown, depth: number): unknown {
    if (depth > 128) throw new RangeError('depth')
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
    if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? 0 : value
    if (typeof value !== 'object' || ancestors.has(value)) throw new TypeError('data')
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    if (
      (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) ||
      Object.getOwnPropertySymbols(value).length
    )
      throw new TypeError('prototype')
    ancestors.add(value)
    if (array) {
      // A dense array has one own key per slot plus length. Reading descriptors
      // also rejects holes masked by extra keys, accessors and hidden entries.
      const n = value.length
      if (Object.getOwnPropertyNames(value).length !== n + 1) throw new TypeError('sparse')
      const copy = new Array<unknown>(n)
      for (let i = 0; i < n; i++) {
        const d = Object.getOwnPropertyDescriptor(value, i)
        if (!d?.enumerable || !('value' in d)) throw new TypeError('data')
        copy[i] = visit(d.value, depth + 1)
      }
      ancestors.delete(value)
      return Object.freeze(copy)
    }
    const entries = Object.getOwnPropertyNames(value)
      .sort()
      .map((key) => {
        const d = Object.getOwnPropertyDescriptor(value, key)
        if (!d?.enumerable || !('value' in d)) throw new TypeError('data')
        return [key, visit(d.value, depth + 1)] as const
      })
    ancestors.delete(value)
    return Object.freeze(Object.fromEntries(entries))
  }
  return visit(input, 0) as T
}
/** Return the SHA-256 of canonical JSON or the exact bytes of a binary asset. */
export function digest(value: unknown): string {
  return bytesToHex(
    sha256(
      value instanceof Uint8Array ? value : new TextEncoder().encode(JSON.stringify(snapshot(value))),
    ),
  )
}

export { ok, fail, type Result } from './result.js'
