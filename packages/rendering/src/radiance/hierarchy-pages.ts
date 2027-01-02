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
const name = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => v.trim() === v)
const bandShape = z.strictObject({
  band: name,
  unit: z.literal('W/(m^2*sr)'),
  basis: name.default('panel.normal.v1'),
})
const bandManifest = manifest.extend({
  format: z.literal('radiance.band.f64le@1'),
  ...bandShape.shape,
  basis: name,
})
export type BandManifest = Readonly<z.output<typeof bandManifest>>
export type BandIdentity = Readonly<z.output<typeof bandShape>>
type Entry = HierarchyManifest | BandManifest
export function bandIdentity(input: z.input<typeof bandShape>): BandIdentity {
  return Object.freeze(bandShape.parse(input))
}

function metadata(meaning: BandIdentity) {
  return new TextEncoder().encode(JSON.stringify([meaning.unit, meaning.band, meaning.basis]))
}
function offset(label?: Uint8Array) {
  return label ? header + 1 + Math.ceil(label.byteLength / 8) : header
}

/** Detach the full numeric snapshot synchronously before yielding at the digest.
 * Version 1 is the existing photometric layout. Version 2 commits the physical
 * unit, band and directional basis in the payload, not just in the manifest. */
async function payload(s: HierarchyData, meaning?: BandIdentity) {
  if (!littleEndian) invalid('endian')
  const label = meaning && metadata(meaning),
    start = offset(label)
  const words = new Float64Array(start + s.rows.length + s.cells.length)
  words.set([label ? 2 : 1, s.count, s.leafSize])
  const data = new Uint8Array(words.buffer)
  if (label) {
    words[header] = label.length
    data.set(label, 8 * (header + 1))
  }
  words.set(s.rows, start)
  words.set(s.cells, start + s.rows.length)
  const digest = await farPageDigest(data)
  return { data, shape: { count: s.count, leafSize: s.leafSize, bytes: data.length, digest } }
}

export async function encode(s: HierarchyData) {
  const { data, shape } = await payload(s)
  return { data, entry: Object.freeze(manifest.parse({ ...shape, format: 'radiance.area.f64le@1' })) }
}

export async function encodeBand(s: HierarchyData, meaning: BandIdentity) {
  const { data, shape } = await payload(s, meaning)
  return {
    data,
    entry: Object.freeze(bandManifest.parse({ ...shape, ...meaning, format: 'radiance.band.f64le@1' })),
  }
}

type Contents = Omit<HierarchyData, 'revision'>
type Cached = {
  cancelled?: boolean
  refs: number
  bytes: number
  pending: boolean
  content: Promise<Contents>
  used: number
}
type Fetch<E> = (entry: E) => Promise<Uint8Array>
const dimensions = (count: number, leafSize: number) =>
  2 ** Math.ceil(Math.log2(Math.ceil(count / leafSize)))

async function unpack<E extends Entry>(
  entry: E,
  fetch: Fetch<E>,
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
  const label = entry.format === 'radiance.band.f64le@1' ? metadata(entry) : undefined
  if (version !== (label ? 2 : 1) || count !== entry.count || leafSize !== entry.leafSize)
    invalid('header')
  if (
    label &&
    (words[header] !== label.byteLength || label.some((b, i) => data[8 * (header + 1) + i] !== b))
  )
    invalid('meaning')
  const start = offset(label)
  const rows = words.subarray(start, start + count * width),
    cells = words.subarray(start + count * width)
  return { count, leafSize, leaves: dimensions(count, leafSize), rows, cells }
}

/** The content pool is independent of the grant: each lease must prove a fresh,
 * exact authorized read. Only the authority can publish a manifest. */
function cache<T, E extends Entry>(
  limitBytes: number,
  integrate: (s: HierarchyData, q: HierarchyQuery) => T,
  parse: (x: unknown) => E,
) {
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
  async function acquire(
    entry: E,
    read: observation.Observation,
    fetch: Fetch<E>,
    rebuild?: Fetch<E>,
  ): Promise<{ item: Cached; contents: Contents }> {
    const { digest, bytes } = entry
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
          item!.cancelled = !observation.valid(read)
          used -= bytes
          pages.delete(digest)
        },
      )
    }
    item.refs++
    item.used = ++now

    try {
      return { item, contents: await item.content }
    } catch (error) {
      item.refs--
      // Only a cancelled producer permits a new load under another grant.
      // Its failed reservation has been retired before the waiters resume.
      if (item.cancelled && observation.valid(read)) return acquire(entry, read, fetch, rebuild)
      throw error
    }
  }
  /** If supplied, rebuild materializes the original authorized snapshot on read
   * failure. The same expected bytes and digest apply to the replacement. */
  async function open(
    read: observation.Observation,
    field: string,
    fetch: Fetch<E>,
    rebuild?: Fetch<E>,
  ) {
    if (!observation.valid(read) || read.quality !== 'exact' || !read.permittedFields.includes(field))
      invalid('authority')
    const entry = parse(read.values[field])
    const { count, leafSize, bytes } = entry
    const label = entry.format === 'radiance.band.f64le@1' ? metadata(entry) : undefined
    if (bytes !== 8 * (offset(label) + count * width + 2 * stride * dimensions(count, leafSize)))
      invalid('dimensions')
    const { item, contents } = await acquire(entry, read, fetch, rebuild)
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

export function pageCache<T>(limitBytes: number, integrate: (s: HierarchyData, q: HierarchyQuery) => T) {
  return cache(limitBytes, integrate, (x) => Object.freeze(manifest.parse(x)))
}
export function bandPageCache<T>(
  limitBytes: number,
  meaning: BandIdentity,
  integrate: (s: HierarchyData, q: HierarchyQuery) => T,
) {
  return cache(limitBytes, integrate, (x) => {
    const entry = Object.freeze(bandManifest.parse(x))
    if (entry.band !== meaning.band || entry.basis !== meaning.basis || entry.unit !== meaning.unit)
      invalid('meaning')
    return entry
  })
}
