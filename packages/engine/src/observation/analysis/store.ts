import { recordSchema } from './schema.js'
import { digest, snapshot } from '../../cinematic/data.js'
import { reject } from './source.js'
import type { Descriptor } from './execute.js'
import type { compare } from './records.js'

export type RecordData = Descriptor | ReturnType<typeof compare>
export type Chunk = { hash: string; length: number; format: 'f64le'; values: number[] }
type Archive = { version: 1; key: string; document: RecordData; chunks: Record<string, Chunk> }
function reference(values: number[]) {
  const bytes = new Uint8Array(8 * values.length),
    view = new DataView(bytes.buffer)
  values.forEach((x, i) => view.setFloat64(i * 8, x, true))
  return { format: 'f64le' as const, hash: digest(bytes), length: bytes.byteLength }
}
/** Separate numeric payloads from the manifest, keeping the typed reference at each path. */
export function pack(data: RecordData): Archive {
  if (!recordSchema.safeParse(data).success) reject('corrupt')
  const chunks: Record<string, Chunk> = {}
  const doc = JSON.parse(
    JSON.stringify(snapshot(data), (_key, v: unknown) => {
      if (Array.isArray(v) && v.length >= 32 && v.every((x) => typeof x === 'number')) {
        const ref = reference(v)
        chunks[ref.hash] = { ...ref, values: v }
        return { spatialChunk: ref }
      }
      return v
    }),
  )
  return snapshot({ version: 1, key: digest(doc), document: doc, chunks })
}
export function unpack(archive: Archive): RecordData {
  const { version, key, document, chunks } = snapshot(archive)
  if (
    version !== 1 ||
    document.version !== 1 ||
    !['spatial-descriptor', 'spatial-comparison'].includes(document.schema) ||
    key !== digest(document)
  )
    reject('corrupt')
  const seen = new Set<string>()
  const data = JSON.parse(JSON.stringify(document), (_key, v) => {
    if (!v || typeof v !== 'object' || !Object.hasOwn(v, 'spatialChunk')) return v
    const ref = v.spatialChunk,
      part = chunks[ref.hash]
    if (
      !part ||
      !Array.isArray(part.values) ||
      part.values.some((x) => !Number.isFinite(x)) ||
      digest(reference(part.values)) !== digest(ref) ||
      part.hash !== ref.hash ||
      part.length !== ref.length ||
      part.format !== ref.format
    )
      reject('corrupt', ref.hash)
    seen.add(ref.hash)
    return part.values
  })
  if (seen.size !== Object.keys(chunks).length || !recordSchema.safeParse(data).success)
    reject('corrupt')
  return snapshot(data)
}
export interface Storage {
  read(key: string): Promise<Archive | undefined>
  /** Make the validated record visible in one synchronous transaction. */
  publish(key: string, blob: Archive): void
}
/** A host owns persistence and supplies its current read/write authority for each transaction. */
export function repository(
  storage: Storage,
  access: (key: string, effect: 'read' | 'write') => boolean,
) {
  function check(key: string, mode: 'read' | 'write') {
    if (!access(key, mode)) reject('authority')
  }
  return {
    async load(key: string) {
      check(key, 'read')
      const file = await storage.read(key)
      check(key, 'read')
      if (!file || file.key !== key) reject('missing')
      return unpack(file)
    },
    save(value: RecordData) {
      const file = pack(value)
      check(file.key, 'write')
      unpack(file)
      storage.publish(file.key, file)
      return file.key
    },
  }
}
