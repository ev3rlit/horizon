import { z } from 'zod'
import { EngineFault, issue } from '../result.js'

const ordinal = z.int().positive()
export const headerSchema = z.strictObject({
  kind: z.enum(['resident', 'execution']),
  version: z.literal(1),
  leaseId: ordinal,
  slot: z.int().min(0).max(15),
  ownerGeneration: ordinal,
  session: ordinal,
  request: ordinal,
  packet: z.int().nonnegative(),
  chunkBytes: z
    .int()
    .min(1)
    .max(1024 * 1024),
  phase: z.enum(['hello', 'install', 'run', 'checkpoint', 'release']),
})
export type Header = z.infer<typeof headerSchema>
// A slot can be installed under a new lease only after both counters advance.
// Classify identity before a chunk reaches any current request's receiver.
export function ownership(header: Header, active: Header) {
  if (header.session !== header.leaseId || header.kind !== active.kind || header.slot !== active.slot)
    return 'invalid'
  const lease = Math.sign(header.leaseId - active.leaseId)
  if (lease !== Math.sign(header.ownerGeneration - active.ownerGeneration)) return 'invalid'
  return lease < 0 ? 'past' : lease > 0 ? 'next' : 'current'
}
export type Kind = Header['kind'] | 'prediction'
export const MiB = 1024 * 1024
export function fault(domain: 'world' | 'execution', key: string, context: Record<string, number> = {}) {
  return new EngineFault(
    issue(domain + '.' + key, {
      phase: 'effect',
      context,
      ...(key === 'cancelled' && { kind: 'cancelled' as const }),
    }),
  )
}
export type Send = (message: unknown, transfer?: ArrayBuffer[]) => void
export function limit(phase: Header['phase']) {
  return (phase === 'install' ? 16 : phase === 'checkpoint' ? 32 : 8) * MiB
}
const encoder = new TextEncoder()
// Structured clone carries small objects directly. Larger messages travel as
// consecutive UTF-8 chunks plus binary attachments. Never stringify -0 as 0.
export function encode(value: unknown) {
  const buffers: Uint8Array[] = []
  const text = JSON.stringify([value], function (_key, v) {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new RangeError('Unrepresentable number')
      if (Object.is(v, -0)) return { $cpu: 'minusZero' }
    }
    if (v === undefined) return { $cpu: 'undefined' }
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) {
      const bytes =
        v instanceof ArrayBuffer
          ? new Uint8Array(v)
          : new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
      return { $cpu: v.constructor.name, index: buffers.push(bytes) - 1 }
    }
    if (v && typeof v === 'object' && Object.hasOwn(v, '$cpu'))
      return { $cpu: 'entries', entries: Object.entries(v) }
    return v
  })
  const body = encoder.encode(text)
  return { size: buffers.reduce((n, b) => n + b.byteLength, body.byteLength), parts: [body, ...buffers] }
}
type Encoded = ReturnType<typeof encode>
// Only for inert data trees built by the engine. A replacer callback
// per scalar is expensive on full images. If any value needs a wire marker,
// use the ordinary codec for the entire record, including attachment indices.
function plain(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0)
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value !== 'object' || Object.hasOwn(value, '$cpu') || 'toJSON' in value) return false
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) if (!plain(value[i])) return false
    return true
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return false
  for (const key in value) if (!plain((value as Record<string, unknown>)[key])) return false
  return true
}
export function encodeCheckpoint(value: unknown): Encoded {
  if (!plain(value)) return encode(value)
  const body = encoder.encode(JSON.stringify([value]))
  return { size: body.byteLength, parts: [body] }
}
// A transfer only replaces a copy for whole, unique payload buffers.
// Splitting into packets creates fresh storage even for a transferred source.
export function movedBytes(encoded: Encoded, transfer: ArrayBuffer[] = []) {
  const pending = new Set(transfer)
  let moved = 0
  for (let i = 1; i < encoded.parts.length && pending.size; i++) {
    const part = encoded.parts[i]
    if (part.byteLength === part.buffer.byteLength && pending.delete(part.buffer as ArrayBuffer))
      moved += part.byteLength
  }
  if (pending.size || new Set(transfer).size !== transfer.length)
    throw new RangeError('Invalid CPU buffer transfer')
  return moved
}
export function transmit(
  send: Send,
  header: Header,
  value: unknown,
  encoded: Encoded,
  transfer: ArrayBuffer[] = [],
  chunkBytes = header.chunkBytes,
  framed = header.kind === 'resident' && header.phase === 'checkpoint',
) {
  const { size, parts } = encoded
  if (size > limit(header.phase))
    throw fault(header.kind === 'resident' ? 'world' : 'execution', 'workerCapacity', {
      actual: size,
      limit: limit(header.phase),
    })
  const moved = movedBytes(encoded, transfer)
  if (size <= chunkBytes) {
    // An inert reply has already been encoded to enforce the wire limit.
    // Use the existing one-part framing, even below the chunk boundary. Only
    // the encoder's fresh UTF-8 allocation changes hands, never caller storage.
    if (framed && parts.length === 1) {
      const chunk = parts[0]
      send({ header, size, part: 0, chunk, lengths: [size] }, [chunk.buffer as ArrayBuffer])
      return
    }
    send({ header, size, value, ...(moved && { moved }) }, transfer)
    return
  }
  const lengths = parts.map((p) => p.byteLength)
  let packet = 0
  for (const [part, bytes] of parts.entries()) {
    for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
      const chunk = bytes.slice(offset, offset + chunkBytes)
      send(
        { header: { ...header, packet: packet++ }, size, part, chunk, ...(packet === 1 && { lengths }) },
        [chunk.buffer],
      )
    }
  }
  // Chunked sends copy into exact-sized payloads. Honor transfer ownership
  // even when a single backing store was split into multiple messages.
  if (transfer.length) structuredClone(null, { transfer })
}
export function decode([text, ...parts]: Uint8Array[]) {
  const body = new TextDecoder('utf-8', { fatal: true }).decode(text)
  const [value] = JSON.parse(body)
  // Ordinary JSON needs no walk. Escaped keys can still spell "$cpu".
  if (!body.includes('"$cpu"') && !body.includes('\\u')) return value
  // Restore markers in one pass. Assigning undefined here preserves an own
  // property, whereas returning it from a JSON.parse reviver deletes it.
  function restore(item: unknown): unknown {
    if (!item || typeof item !== 'object') return item
    const values = item as Record<string, unknown>
    if (Object.hasOwn(item, '$cpu')) {
      const index = values.index as number
      switch (values.$cpu) {
        case 'minusZero':
          return -0
        case 'undefined':
          return undefined
        case 'entries':
          return Object.fromEntries(restore(values.entries) as [string, unknown][])
        case 'Float32Array':
          return new Float32Array(parts[index].buffer)
        case 'Uint8Array':
          return parts[index]
        case 'ArrayBuffer':
          return parts[index].buffer
        default:
          throw new Error('Invalid attachment')
      }
    }
    for (const key of Object.keys(item)) values[key] = restore(values[key])
    return item
  }
  return restore(value)
}
export function receiver(reserve?: (amount: number) => void) {
  let partial:
    | { parts: Uint8Array[]; index: number; offset: number; packet: number; size: number; first: Header }
    | undefined
  return (message: unknown) => {
    const {
      header,
      size,
      value,
      chunk,
      part,
      lengths,
      moved = 0,
    } = message as {
      header: Header
      size: number
      value: unknown
      chunk?: Uint8Array
      part: number
      lengths: number[]
      moved?: number
    }
    const h = headerSchema.parse(header)
    const invalid = () => fault(h.kind === 'resident' ? 'world' : 'execution', 'workerProtocol')
    if (!Number.isSafeInteger(size) || size < 1 || size > limit(h.phase)) throw invalid()
    if (!chunk && size <= h.chunkBytes) {
      const payload = encode(value)
      if (
        partial ||
        h.packet !== 0 ||
        payload.size !== size ||
        !Number.isSafeInteger(moved) ||
        moved < 0 ||
        moved > size - payload.parts[0].byteLength
      )
        throw invalid()
      reserve?.(size * 2 - moved)
      return { header: h, value, size }
    }
    if (!(chunk instanceof Uint8Array) || chunk.byteLength > h.chunkBytes || !chunk.byteLength)
      throw invalid()
    if (!partial) {
      if (h.packet !== 0 || part !== 0 || moved !== 0) throw invalid()
      if (
        !Array.isArray(lengths) ||
        !lengths.length ||
        lengths.length > 65536 ||
        !lengths[0] ||
        !lengths.every((n) => Number.isSafeInteger(n) && n >= 0) ||
        lengths.reduce((a, b) => a + b, 0) !== size
      )
        throw invalid()
      reserve?.(size * 2)
      if (lengths.length === 1 && chunk.byteLength === size)
        return { header: h, value: decode([chunk]), size }
      partial = {
        parts: lengths.map((n) => new Uint8Array(n)),
        index: 0,
        offset: 0,
        packet: 0,
        size,
        first: h,
      }
    }
    const p = partial
    if (size !== p.size || p.packet++ !== h.packet || part !== p.index || !matches(h, p.first))
      throw invalid()
    p.parts[part].set(chunk, p.offset)
    p.offset += chunk.length
    if (p.offset === p.parts[part].length) {
      p.offset = 0
      do p.index++
      while (p.index < p.parts.length && !p.parts[p.index].length)
    }
    if (p.index < p.parts.length) return
    partial = undefined
    return { header: p.first, value: decode(p.parts), size }
  }
}
export function matches(actual: Header, expected: Header) {
  return (Object.keys(expected) as (keyof Header)[]).every(
    (k) => k === 'packet' || actual[k] === expected[k],
  )
}
