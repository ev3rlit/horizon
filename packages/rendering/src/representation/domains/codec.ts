import { fail } from '../../ir/fault'
import type { Ray } from '../../far/space/brick'
import type { Vec3 } from '../../scene/types'
import { pageHash } from '../../virtual/codec'

type Kind = 'VOX1' | 'STA1' | 'PNT1'

/** Versioned pages. Like geometry pages, the checksum guards against accidental
 * damage. The resource owner still verifies the immutable publication digest. */
export function envelope(kind: Kind, header: object, payload = new Uint8Array()) {
  const metadata = new TextEncoder().encode(JSON.stringify(header))
  const bytes = new Uint8Array(16 + metadata.length + payload.length)
  const view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode(kind))
  view.setUint32(4, metadata.length, true)
  view.setUint32(8, payload.length, true)
  bytes.set(metadata, 16)
  bytes.set(payload, 16 + metadata.length)
  view.setUint32(12, pageHash(bytes.subarray(16)), true)
  return bytes
}

export function unpack<T>(kind: Kind, bytes: Uint8Array) {
  const invalid = () => fail('representationPage', [kind], 'Invalid or damaged representation page.')
  if (bytes.length < 16 || [...kind].some((s, i) => bytes[i] !== s.charCodeAt(0))) invalid()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = view.getUint32(4, true)
  if (
    16 + n + view.getUint32(8, true) !== bytes.length ||
    view.getUint32(12, true) !== pageHash(bytes.subarray(16))
  )
    invalid()
  try {
    const header = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(16, 16 + n)),
    )
    if (typeof header !== 'object' || !header || Array.isArray(header)) return invalid()
    return { header: header as T, payload: bytes.subarray(16 + n) }
  } catch {
    return invalid()
  }
}

export function vec(v: Vec3): Vec3 {
  if (!Array.isArray(v) || v.length !== 3 || ![v[0], v[1], v[2]].every(Number.isFinite))
    fail('representationVector', [], 'Expected a finite 3D vector.')
  return [v[0], v[1], v[2]]
}
export function ray(input: Ray): Ray {
  const [x, y, z] = vec(input.direction)
  const norm = Math.hypot(x, y, z)
  if (!(norm > 0 && Number.isFinite(norm))) fail('representationRay', [], 'Ray has no finite direction.')
  return { origin: vec(input.origin), direction: [x / norm, y / norm, z / norm] }
}
