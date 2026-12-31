/** Binary identities for frozen inputs, observations, sampling and publication. @module */
import { digest } from 'everlight-engine/cinematic/data'
import { fail } from '../ir/fault'

const utf8 = new TextEncoder()

/** Valid UTF-8 sorts by Unicode scalar value. UTF-16 order differs above U+FFFF. */
export function byteOrder(left: string, right: string) {
  for (let i = 0; i < left.length && i < right.length; i++) {
    const a = left.codePointAt(i)!,
      b = right.codePointAt(i)!
    if (a !== b) return a - b
    if (a > 0xffff) i++
  }
  return left.length - right.length
}

/** The descriptor hashes exactly the visible bytes, never the parent buffer or its unused tail. */
export function assetIdentity(a: ArrayBufferView) {
  if (typeof SharedArrayBuffer !== 'undefined' && a.buffer instanceof SharedArrayBuffer)
    fail('frame.input', ['bytes'], 'Provide a detached copy of shared storage')
  return [
    a.constructor.name,
    a.byteLength,
    digest(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)),
  ] as const
}

// Keys are compact descriptors. Large assets are reduced once by assetIdentity.
// Tags 0..6 stand for null, false, true, finite number, string, list, record.
// Strings carry byte lengths, lists and records carry element counts (u32 LE).
export function identityBytes(domain: string, value: unknown) {
  let bytes = new Uint8Array(1024),
    view = new DataView(bytes.buffer),
    at = 0
  const invalid = (): never =>
    fail('frame.input', ['identity', domain], 'Expected a finite, typed offline declaration')
  function grow(amount: number) {
    if (at + amount <= bytes.length) return
    const next = new Uint8Array(Math.max(bytes.length * 2, at + amount))
    next.set(bytes)
    bytes = next
    view = new DataView(bytes.buffer)
  }
  function tag(n: number) {
    grow(1)
    bytes[at++] = n
  }
  function length(x: number) {
    if (x > 0xffffffff) invalid()
    grow(4)
    view.setUint32(at, x, true)
    at += 4
  }
  function string(x: string) {
    if (/[\uD800-\uDFFF]/u.test(x)) invalid()
    tag(4)
    grow(4 + 3 * x.length)
    const result = utf8.encodeInto(x, bytes.subarray(at + 4))
    length(result.written)
    at += result.written
  }
  function write(v: unknown, depth = 0) {
    if (depth > 256) invalid()
    if (v === null) return tag(0)
    if (typeof v === 'boolean') return tag(v ? 2 : 1)
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) invalid()
      tag(3)
      grow(8)
      view.setFloat64(at, v === 0 ? 0 : v, true)
      at += 8
      return
    }
    if (typeof v === 'string') return string(v)
    if (Array.isArray(v)) {
      tag(5)
      length(v.length)
      for (let i = 0; i < v.length; i++) write(v[i], depth + 1)
      return
    }
    if (typeof v !== 'object') return invalid()
    const proto = Object.getPrototypeOf(v)
    if (proto !== null && proto !== Object.prototype) invalid()
    tag(6)
    const record = v as Record<string, unknown>
    const keys = Object.keys(record)
      .filter((k) => record[k] !== undefined)
      .sort(byteOrder)
    length(keys.length)
    for (const k of keys) {
      string(k)
      write(record[k], depth + 1)
    }
  }
  string(domain)
  length(2)
  write(value)
  return bytes.subarray(0, at)
}

export const binaryKey = (domain: string, value: unknown) => digest(identityBytes(domain, value))
