import { z } from 'zod'
import { observation } from '../engine'
import { farPageDigest } from '../representation/residency-digest'
import { invalid, stride, width, type HierarchyStore } from './hierarchy-store'
import type { HierarchyQuery } from './hierarchy'

export type HierarchyData = Pick<
  HierarchyStore,
  'count' | 'leaves' | 'leafSize' | 'cells' | 'rows' | 'revision'
>
const header = 3
const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1
const manifest = z.strictObject({
  format: z.literal('radiance.area.f64le@1'),
  count: z.int().positive(),
  leafSize: z.int().positive(),
  bytes: z.int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type HierarchyManifest = Readonly<z.output<typeof manifest>>
/** Byte snapshots include both the source rows and the derived hierarchy. A new
 * source commit publishes the matching manifest, never an old list of addresses. */
export async function encode(s: HierarchyData): Promise<{ entry: HierarchyManifest; data: Uint8Array }> {
  if (!littleEndian) invalid('endian')
  const body = new Float64Array(header + s.rows.length + s.cells.length)
  body.set([1, s.count, s.leafSize])
  body.set(s.rows, header)
  body.set(s.cells, header + s.rows.length)
  const data = new Uint8Array(body.buffer)
  const digest = await farPageDigest(data)
  const entry = Object.freeze(
    manifest.parse({
      format: 'radiance.area.f64le@1',
      count: s.count,
      leafSize: s.leafSize,
      bytes: data.length,
      digest,
    }),
  )
  return { entry, data }
}

type Contents = Omit<HierarchyData, 'revision'>
type Cached = { refs: number; bytes: number; pending: boolean; content: Promise<Contents>; used: number }
type Fetch = (entry: HierarchyManifest) => Promise<Uint8Array>
const dimensions = (count: number, leafSize: number) =>
  2 ** Math.ceil(Math.log2(Math.ceil(count / leafSize)))

async function unpack(
  entry: HierarchyManifest,
  fetch: Fetch,
  read: observation.Observation,
): Promise<Contents> {
  if (!observation.valid(read)) invalid('authority')
  const body = await fetch(entry)
  if (!observation.valid(read)) invalid('authority')
  if (!(body instanceof Uint8Array) || body.byteLength !== entry.bytes) invalid('bytes')
  const data = new Uint8Array(body)
  if ((await farPageDigest(data)) !== entry.digest) invalid('content')
  if (!observation.valid(read)) invalid('authority')
  const words = new Float64Array(data.buffer)
  const [version, count, leafSize] = words
  if (version !== 1 || count !== entry.count || leafSize !== entry.leafSize) invalid('header')
  const rows = words.subarray(header, header + count * width),
    cells = words.subarray(header + count * width)
  return { count, leafSize, leaves: dimensions(count, leafSize), rows, cells }
}

/** The content pool is independent of the grant: each lease must prove a fresh,
 * exact authorized read. Only the authority can publish a manifest. */
export function pageCache<T>(limitBytes: number, integrate: (s: HierarchyData, q: HierarchyQuery) => T) {
  if (!Number.isSafeInteger(limitBytes) || limitBytes <= 0 || !littleEndian) invalid('capacity')
  const pages = new Map<string, Cached>()
  let used = 0,
    peak = 0,
    now = 0,
    hits = 0,
    misses = 0,
    evictions = 0,
    rebuilds = 0
  function reserve(bytes: number) {
    if (bytes > limitBytes) invalid('capacity')
    while (bytes + used > limitBytes) {
      let oldest = Infinity,
        key: string | undefined
      for (const [id, page] of pages) {
        if (!page.pending && !page.refs && page.used < oldest) {
          key = id
          oldest = page.used
        }
      }
      if (key === undefined) invalid('pinned')
      used -= pages.get(key)!.bytes
      pages.delete(key)
      evictions++
    }
    used += bytes
    peak = Math.max(peak, used)
  }
  /** If supplied, rebuild materializes the original authorized snapshot on read
   * failure. The same expected bytes and digest apply to the replacement. */
  async function open(read: observation.Observation, field: string, fetch: Fetch, rebuild?: Fetch) {
    if (!observation.valid(read) || read.quality !== 'exact' || !read.permittedFields.includes(field))
      invalid('authority')
    const entry = Object.freeze(manifest.parse(read.values[field]))
    const { count, leafSize, bytes, digest } = entry
    if (bytes !== 8 * (header + count * width + 2 * stride * dimensions(count, leafSize)))
      invalid('dimensions')
    let item = pages.get(digest)
    if (item) hits++
    else {
      reserve(bytes)
      misses++
      item = {
        refs: 0,
        bytes,
        pending: true,
        used: now,
        content: Promise.resolve().then(async () => {
          try {
            return await unpack(entry, fetch, read)
          } catch (error) {
            if (!rebuild || !observation.valid(read)) throw error
            rebuilds++
            return unpack(entry, rebuild, read)
          }
        }),
      }
      pages.set(digest, item)
      item.content.then(
        () => {
          item!.pending = false
        },
        () => {
          used -= bytes
          pages.delete(digest)
        },
      )
    }
    item.refs++
    item.used = ++now
    let held: Cached | undefined = item
    let source: HierarchyData | undefined
    const valid = () => held !== undefined && observation.valid(read)
    const release = () => {
      if (held) {
        held.refs--
        held = undefined
        source = undefined
      }
    }
    try {
      const contents = await item.content
      if (contents.count !== count || contents.leafSize !== leafSize || item.bytes !== bytes)
        invalid('header')
      if (!valid()) invalid('authority')
      source = { ...contents, revision: () => read.revision }
      return Object.freeze({
        valid,
        release,
        query(q: HierarchyQuery = {}) {
          if (!valid() || !source) invalid('authority')
          const result = integrate(source, q)
          if (!valid()) invalid('authority')
          return result
        },
      })
    } catch (e) {
      release()
      throw e
    }
  }
  return Object.freeze({
    open,
    stats: () => ({
      bytes: used,
      peak,
      limitBytes,
      pages: pages.size,
      hits,
      misses,
      evictions,
      rebuilds,
      pinned: Array.from(pages.values()).reduce((p, item) => p + item.refs, 0),
    }),
  })
}
