import { fail } from '../../ir/fault'
import { bakeMaterial, materialMip, type MaterialGrid, type MaterialTile } from './bake'
import { whole, type Surface } from './node'
import type { MaterialPage } from './runtime-pages'
import type { RasterEdge } from './runtime-raster'

/** A square finite pyramid. The finest level has interior × 2^coarsest texels on each axis. */
export type MaterialPyramid = Readonly<{
  coarsest: number
  interior?: number
  border?: number
  edge?: RasterEdge
  /** Exact box reductions are the default. An analytical footprint samples the
   * requested mip directly with the wider filter, for procedural far-field cuts. */
  mipFilter?: 'exact' | 'footprint'
}>

/** Computes the actual CPU page and maximum concurrent plane scratch sizes in bytes.
 * Spread this result into createMaterialPages when retaining Float32 material tiles. */
export function materialPageLayout(pyramid: MaterialPyramid) {
  const { coarsest, interior = 128, border = 4, edge = 'clamp' } = pyramid
  if (
    pyramid.mipFilter !== undefined &&
    pyramid.mipFilter !== 'exact' &&
    pyramid.mipFilter !== 'footprint'
  )
    fail('material.domain', ['mipFilter'], 'Expected exact or footprint.')
  whole(coarsest, 'coarsest', 0, 13)
  whole(interior, 'interior', 1, 8192)
  whole(border, 'border', 0, interior)
  const width = whole(interior * 2 ** coarsest, 'width', 1, 8192)
  if (edge !== 'repeat' && edge !== 'clamp')
    fail('material.domain', ['edge'], 'Unsupported chart boundary')
  const block = Math.min(width, Math.max(128, 2 ** coarsest))
  // Four RGBA float planes plus the first, quarter-sized reduction while it is written.
  return {
    coarsest,
    interior,
    border,
    edge,
    width,
    block,
    pageBytes: (interior + 2 * border) ** 2 * 64,
    scratchBytes: block ** 2 * 80,
  }
}

// Split a border into monotonically increasing runs to preserve the original texel
// centres and clamped or wrapped chart boundary in each high-resolution bake.
function runs(origin: number, length: number, count: number, limit: number, edge: RasterEdge) {
  const items: { from: number; to: number; size: number }[] = []
  for (let i = 0; i < length; i++) {
    const at = origin + i
    const from =
      edge === 'repeat' ? ((at % count) + count) % count : Math.min(count - 1, Math.max(0, at))
    const tail = items.at(-1)
    if (tail && tail.size < limit && tail.from + tail.size === from) tail.size++
    else items.push({ from, to: i, size: 1 })
  }
  return items
}

/** Produces one complete four-plane virtual page including the stored border.
 * Exact mips use the same reductions as a full bake, in aligned bounded blocks.
 * The optional analytical filter evaluates only texels of the requested level.
 * The resulting origin is in mip coordinates and includes the border. */
export function bakeMaterialPage(
  surface: Surface,
  pyramid: MaterialPyramid & Omit<MaterialGrid, 'region' | 'width' | 'height'>,
  page: MaterialPage,
): MaterialTile {
  const { coarsest, interior, border, edge, width, block, pageBytes, scratchBytes } =
    materialPageLayout(pyramid)
  const { signal, inputs, extentM, samples, budgetBytes = 256 * 1024 * 1024 } = pyramid
  signal?.throwIfAborted()
  if (!(pageBytes + scratchBytes <= budgetBytes))
    fail(
      'material.budget',
      ['budgetBytes'],
      'The CPU page and mip scratch space exceed the budget',
      { pageBytes, scratchBytes, budgetBytes },
      'validation',
    )
  const count = width / 2 ** whole(page.mip, 'mip', 0, coarsest)
  const levels = pyramid.mipFilter === 'footprint' ? 0 : page.mip
  const factor = 2 ** levels
  const sourceWidth = count * factor
  const x = whole(page.x, 'x', 0, count / interior - 1) * interior - border
  const y = whole(page.y, 'y', 0, count / interior - 1) * interior - border
  const size = interior + 2 * border
  const planes = Array.from({ length: 4 }, () => new Float32Array(size * size * 4))
  const rows = runs(y, size, count, block / factor, edge)
  const columns = runs(x, size, count, block / factor, edge)
  for (const row of rows)
    for (const column of columns) {
      const region = {
        x: column.from * factor,
        y: row.from * factor,
        width: column.size * factor,
        height: row.size * factor,
      }
      let chunk = bakeMaterial(surface, {
        width: sourceWidth,
        height: sourceWidth,
        extentM,
        region,
        signal,
        samples: samples ?? (levels !== page.mip ? 4 : 1),
        inputs,
        budgetBytes: scratchBytes,
      })
      for (let level = 0; level < levels; level++) chunk = materialMip(chunk)
      for (let p = 0; p < planes.length; p++)
        for (let j = 0; j < row.size; j++) {
          const start = j * column.size * 4
          planes[p].set(
            chunk.planes[p].subarray(start, start + column.size * 4),
            ((row.to + j) * size + column.to) * 4,
          )
        }
    }
  return { x, y, width: size, height: size, planes }
}
