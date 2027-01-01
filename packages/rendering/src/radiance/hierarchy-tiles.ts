import { z } from 'zod'
import { box, vector } from './field'
import type { HierarchyQuery } from './hierarchy'
import { invalid, stride, width, type HierarchyStore } from './hierarchy-store'

/** Sparse pages refine only overlapping boxes. A clipmap refines nested squares
 * at doubling world radii per pair of binary levels. Both visit the same tree. */
export const tilePolicy = z.discriminatedUnion('strategy', [
  z.strictObject({ strategy: z.literal('sparse'), regions: z.array(box).readonly() }),
  z.strictObject({ strategy: z.literal('clipmap'), eye: vector, radius: z.number().positive() }),
])
export type TilePolicy = Readonly<z.output<typeof tilePolicy>>
export type Tiles = ReadonlyMap<number, Float64Array>

export function residency<T>(
  source: HierarchyStore,
  integrate: (s: HierarchyStore, q: HierarchyQuery, pages: Tiles) => T,
) {
  const { cells, rows, count, leaves, leafSize } = source
  const changed = source.track()
  let pages = new Map<number, Float64Array>(),
    revision = -1,
    bytes = 0

  // Positive addresses are summaries. Negative leaf addresses hold source rows.
  // Prepare the whole replacement before retiring the previous cut.
  function prepare(input: TilePolicy, capacityBytes = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(capacityBytes) || capacityBytes < 0) invalid('capacity')
    const policy = tilePolicy.parse(input)
    const fresh = new Map<number, Float64Array>()
    let incoming = 0,
      reused = 0,
      elements = 0,
      total = 0
    function retain(id: number, data: Float64Array, offset: number, size: number) {
      let page = pages.get(id)
      if (page && changed[Math.abs(id)] <= revision) reused++
      else {
        // Reserve the replacement before retiring any page from the last valid view.
        if (bytes + incoming + size * data.BYTES_PER_ELEMENT > capacityBytes) invalid('capacity')
        page = data.slice(offset, offset + size)
        incoming += page.byteLength
      }
      fresh.set(id, page)
      total += page.byteLength
    }
    function visit(node: number, start: number, span: number, level: number) {
      if (start >= count) return
      const o = node * stride
      retain(node, cells, o, stride)
      if (policy.strategy === 'sparse') {
        if (
          !policy.regions.some(({ minimum, maximum }) =>
            minimum.every((v, j) => v <= cells[o + 6 + j] && maximum[j] >= cells[o + j]),
          )
        )
          return
      } else {
        const radius = policy.radius * 2 ** Math.ceil(level / 2)
        if (policy.eye.some((x, j) => x + radius < cells[o + j] || x - radius > cells[o + 6 + j])) return
      }
      if (node >= leaves) {
        const n = Math.min(span, count - start)
        retain(-node, rows, start * width, n * width)
        elements += n
      } else {
        visit(2 * node, start, span / 2, level - 1)
        visit(2 * node + 1, start + span / 2, span / 2, level - 1)
      }
    }
    visit(1, 0, leafSize * leaves, Math.log2(leaves))
    const peak = bytes + incoming
    if (peak > capacityBytes) invalid('capacity')
    pages = fresh
    bytes = total
    revision = source.revision()
    return { revision, bytes, incoming, peak, pages: pages.size, reused, elements }
  }
  return {
    prepare,
    query(q: Omit<HierarchyQuery, 'mode' | 'costs'> = {}) {
      if (revision !== source.revision()) invalid('stale')
      return integrate(source, { ...q, mode: 'tree' }, pages)
    },
  }
}
