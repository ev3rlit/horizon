/** A game can import just this reader and publish.mts output. No scan, variant
 * templates, swatches, or eager catalog imports are reachable from this entry. */
import { z } from 'zod'
import {
  createMaterialGraph,
  materialPalette,
  materialPrimitives,
  restoreMaterialGraph,
  type MaterialBundle,
} from '@everlight/rendering/material'

const definition = z
  .strictObject({ path: z.string(), variant: z.string().min(1).optional(), digest: z.string().min(1) })
  .readonly()
const manifest = z
  .strictObject({
    version: z.literal(1),
    revision: z.string().min(1),
    contents: z
      .array(
        z
          .strictObject({
            id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
            use: z.string().min(1),
            packages: z.array(definition).readonly(),
            blocked: z.literal('extentM').optional(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly()
type Library = z.output<typeof manifest>
type Item = Library['contents'][number]
type Selection = Item['packages'][number]
const host = {
  functions: materialPrimitives,
  palette: materialPalette,
  environment: { 'room@1': '1', 'finish@1': '1' },
}
const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))

/** The supplied port owns all IO. A single instance pins one revision. Cached
 * bytes are immutable, while edits and undo stacks are private to each caller. */
export async function installedMaterials(
  load: (name: string) => Promise<Uint8Array>,
  { revision, maxBytes = 256 * 1024 }: { revision: string; maxBytes?: number },
) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw RangeError('Invalid cache limit')
  const raw = await load('index.json')
  const index = manifest.parse(decode(raw))
  if (index.revision !== revision) throw Error('Catalog revision changed')
  const byName = new Map<string, Item>()
  for (const item of index.contents) {
    for (const key of [item.id, item.use]) {
      if (byName.has(key)) throw Error('Duplicate catalog key ' + key)
      byName.set(key, item)
    }
    if ((item.packages.length === 0) !== Boolean(item.blocked)) throw Error('Expected a selection or a blocked extent')
    const variants = new Set<string | undefined>()
    for (const [i, p] of item.packages.entries()) {
      if (p.path !== item.id + '.' + i + '.json' || variants.has(p.variant) || (!p.variant && i))
        throw Error('Invalid or duplicate selection ' + item.id)
      variants.add(p.variant)
    }
  }
  const bodies = new Map<string, Uint8Array>()
  const pending = new Map<string, Promise<Uint8Array>>()
  let bytes = 0,
    reads = 0,
    readBytes = 0,
    hits = 0,
    joined = 0,
    closed = false
  function check() {
    if (closed) throw Error('Library closed')
  }
  async function fetchBody(item: Item, selection: Selection) {
    reads++
    const encoded = Uint8Array.from(await load(selection.path))
    check()
    readBytes += encoded.byteLength
    const session = restoreMaterialGraph(decode(encoded) as MaterialBundle, host, selection.digest)
    const binding = session.read().catalog
    if (!binding?.extentM || binding.use !== item.use || binding.variant !== selection.variant)
      throw Error('Mismatched material binding')
    if (encoded.byteLength <= maxBytes) {
      while (bodies.size && bytes + encoded.byteLength > maxBytes) {
        const [key, old] = bodies.entries().next().value!
        bytes -= old.byteLength
        bodies.delete(key)
      }
      bodies.set(selection.path, encoded)
      bytes += encoded.byteLength
    }
    return encoded
  }
  async function open(key: string, variant?: string) {
    check()
    const item = byName.get(key)
    if (!item || item.blocked) throw RangeError('Unavailable material ' + key)
    const selection =
      variant === undefined ? item.packages[0] : item.packages.find((s) => s.variant === variant)
    if (!selection) throw RangeError('Unknown selection ' + variant)
    const { path } = selection
    let body = bodies.get(path)
    if (body) {
      bodies.delete(path)
      bodies.set(path, body)
      hits++
    } else {
      let job = pending.get(path)
      if (job) joined++
      else {
        job = Promise.resolve()
          .then(() => {
            check()
            return fetchBody(item, selection)
          })
          .finally(() => pending.delete(path))
        pending.set(path, job)
      }
      body = await job
    }
    check()
    return createMaterialGraph({ ...host, source: (decode(body) as MaterialBundle).graph })
  }
  return {
    revision: index.revision,
    search(query: string) {
      check()
      const terms = query.toLowerCase().trim().split(/\s+/)
      return index.contents.filter((item) =>
        terms.every((t) => item.use.toLowerCase().includes(t) || item.id.toLowerCase().includes(t)),
      )
    },
    open,
    stats: () => ({
      count: index.contents.length,
      manifestBytes: raw.byteLength,
      reads,
      readBytes,
      bytes,
      hits,
      joined,
      pending: pending.size,
    }),
    close() {
      closed = true
      bodies.clear()
      bytes = 0
    },
  }
}
