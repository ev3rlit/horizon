import type { Raster, Region } from '../field'

/** Continuous distance-dependent level of detail (Strugar 2009), with ranges that follow the
 * measured error of each patch instead of one range per level.
 *
 * Levels count from 0, where a vertex lies on each sample. Negative levels are finer and show the
 * curve between samples. A patch of any level is `quads` x `quads` squares. Inside of the range of
 * its level it is drawn as it is; towards the end of the range its odd vertices slide onto even
 * ones, until it is the patch of the next level.
 *
 * There are no cracks because
 * - a vertex slides by its place and distance alone, so patches of one level agree at an edge;
 * - a patch is split exactly where the range of the finer level reaches it, so a finer patch has
 *   finished its slide where it meets a coarser one;
 * - ranges leave room for a whole patch and the slide of the next level, so a coarser patch has
 *   not begun its slide there, and no edge skips a level. */
export type Layout = Readonly<{
  /** Cells between samples along x and z. */
  cells: readonly [number, number]
  spacing: number
  /** Squares along the edge of a patch: an even number. */
  quads: number
  /** Number of negative levels. */
  refinement: number
  /** The coarsest level. */
  top: number
  /** Distance within which the negative levels are used, m. */
  close: number
}>
/** Part of the range over which a patch slides. */
export const slide = 0.2
/** Room for the rounding of shaders. */
const slack = 1.01

export type LayoutOptions = Pick<Layout, 'quads' | 'refinement'> & Readonly<{ closeDistance: number }>
/** Plans the levels for a raster. Its cells must be a multiple of a patch. */
export function layoutOf(grid: Pick<Raster, 'columns' | 'rows' | 'spacing'>, options: LayoutOptions) {
  const { quads, refinement, closeDistance } = options
  const cells = [grid.columns - 1, grid.rows - 1] as const
  if (cells.some((count) => count % quads !== 0)) return null
  let top = 0
  while (top < 15 && cells.every((count) => count % (quads << (top + 1)) === 0)) top++
  const diagonal = quads * grid.spacing * Math.SQRT2
  const close = refinement > 0 ? Math.max(closeDistance, (diagonal * slack) / (1 - 2 * slide)) : 0
  return { cells, spacing: grid.spacing, quads, refinement, top, close } satisfies Layout
}
const patchesOf = ({ cells, quads }: Layout, level: number) =>
  cells.map((count) => count / (quads << level)) as [number, number]

/** What the heights of a raster mean to the levels. */
export type Relief = Readonly<{
  layout: Layout
  /** Least and greatest height of each patch, per level from 0. */
  low: readonly Float32Array[]
  high: readonly Float32Array[]
  /** Per level from 1: the largest vertical distance between its triangles and the samples, in the
   * area of each patch of the level below, m. */
  error: readonly Float32Array[]
}>
/** Makes an empty relief. `updateRelief` fills it. */
export function createRelief(layout: Layout): Relief {
  const each = (finer: number) =>
    Array.from({ length: layout.top + 1 }, (_, level) => {
      const [x, z] = patchesOf(layout, Math.max(level - finer, 0))
      return new Float32Array(x * z)
    })
  return { layout, low: each(0), high: each(0), error: each(1) }
}

/** Measures the part of a relief that a region of samples can change. */
export function updateRelief(relief: Relief, raster: Raster, region: Region): void {
  const { layout, low, high, error } = relief
  const { quads, top } = layout
  const { data, columns, channels } = raster
  const at = (i: number, j: number) => data[(j * columns + i) * channels]
  for (let level = 0; level <= top; level++) {
    const [across, down] = patchesOf(layout, level)
    const width = quads << level
    // Triangles end at the borders of patches, so a sample matters to those that contain it. One on
    // a border belongs to both sides.
    const range = (start: number, size: number, count: number) => [
      Math.max(0, Math.floor((start - 1) / width)),
      Math.min(count - 1, Math.floor((start + size - 1) / width)),
    ]
    const [x0, x1] = range(region.x, region.width, across)
    const [z0, z1] = range(region.y, region.height, down)
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const own = z * across + x
        let [least, most] = [Infinity, -Infinity]
        if (level === 0) {
          for (let j = z * width; j <= (z + 1) * width; j++)
            for (let i = x * width; i <= (x + 1) * width; i++) {
              const h = at(i, j)
              if (h < least) least = h
              if (h > most) most = h
            }
        } else {
          for (let c = 0; c < 4; c++) {
            const child = (2 * z + (c >> 1)) * 2 * across + 2 * x + (c & 1)
            least = Math.min(least, low[level - 1][child])
            most = Math.max(most, high[level - 1][child])
          }
        }
        low[level][own] = least
        high[level][own] = most
        if (level < top) error[level + 1][own] = errorOf(at, x * width, z * width, width, 2 << level)
      }
  }
}
/** Largest distance between the samples of a square and triangles with legs of `step` cells. */
function errorOf(
  at: (i: number, j: number) => number,
  x: number,
  z: number,
  width: number,
  step: number,
): number {
  let worst = 0
  for (let cz = z - (z % step); cz < z + width; cz += step)
    for (let cx = x - (x % step); cx < x + width; cx += step) {
      const [a, b] = [at(cx, cz), at(cx + step, cz)]
      const [c, d] = [at(cx, cz + step), at(cx + step, cz + step)]
      const [j1, i1] = [Math.min(cz + step, z + width), Math.min(cx + step, x + width)]
      for (let j = Math.max(cz, z); j <= j1; j++) {
        const g = (j - cz) / step
        for (let i = Math.max(cx, x); i <= i1; i++) {
          const f = (i - cx) / step
          const h = f >= g ? a + f * (b - a) + g * (d - b) : a + g * (c - a) + f * (d - c)
          const gap = Math.abs(at(i, j) - h)
          if (gap > worst) worst = gap
        }
      }
    }
  return worst
}

/** Distances up to which a level is used, at the corners of its patches, m. Between the corners
 * they are interpolated, so that neighbours agree. */
export type Ranges = Readonly<{
  corners: readonly Float32Array[]
  /** Greatest range within each patch. */
  most: readonly Float32Array[]
}>
/** Finds ranges such that no error is larger than `limit` metres per metre of distance. */
export function rangesOf({ layout, error }: Relief, limit: number): Ranges {
  const { quads, spacing, top, close } = layout
  const corners: Float32Array[] = []
  const most: Float32Array[] = []
  for (let level = 0; level < top; level++) {
    const [across, down] = patchesOf(layout, level)
    const own = new Float32Array((across + 1) * (down + 1))
    // Without a finer level nothing needs room.
    const finer = level > 0 || close > 0
    const diagonal = finer ? (quads << level) * spacing * Math.SQRT2 * slack : 0
    for (let z = 0; z < down; z++)
      for (let x = 0; x < across; x++) {
        const below = level === 0 ? close : childrenMost(most[level - 1], across, x, z)
        const need = Math.max(error[level + 1][z * across + x] / limit, below + diagonal) / (1 - slide)
        for (let c = 0; c < 4; c++) {
          const corner = (z + (c >> 1)) * (across + 1) + x + (c & 1)
          if (need > own[corner]) own[corner] = need
        }
      }
    corners.push(own)
    const widest = new Float32Array(across * down)
    for (let z = 0; z < down; z++)
      for (let x = 0; x < across; x++) {
        const k = z * (across + 1) + x
        widest[z * across + x] = Math.max(own[k], own[k + 1], own[k + across + 1], own[k + across + 2])
      }
    most.push(widest)
  }
  return { corners, most }
}
const childrenMost = (most: Float32Array, across: number, x: number, z: number) => {
  const first = 2 * z * 2 * across + 2 * x
  return Math.max(most[first], most[first + 1], most[first + 2 * across], most[first + 2 * across + 1])
}

/** The range of the coarsest level, which nothing replaces. */
export const endless = 1e30
export type Patch = Readonly<{
  /** Place in patches of its level. */
  x: number
  z: number
  level: number
  /** Ranges at the corners (0, 0), (1, 0), (0, 1), (1, 1). */
  ranges: readonly [number, number, number, number]
  low: number
  high: number
}>
/** A camera in metres from the first sample, with its height in the world. */
export type Eye = Readonly<{ x: number; y: number; z: number }>
/** The held contact disk in metres from the first bed sample. */
export type Protection = Readonly<{ x: number; z: number; radius: number }>

const outside = (value: number, start: number, end: number) => Math.max(start - value, 0, value - end)

/** Shortest distance from the camera to the boxes around the terrain, m: no visible point is nearer.
 * `pad` is what may be added to heights. */
export function clearance({ layout, low, high }: Relief, eye: Eye, pad: number): number {
  let best = Infinity
  const visit = (level: number, x: number, z: number) => {
    const width = (layout.quads << level) * layout.spacing
    const own = z * patchesOf(layout, level)[0] + x
    const distance = Math.hypot(
      outside(eye.x, x * width, (x + 1) * width),
      outside(eye.z, z * width, (z + 1) * width),
      outside(eye.y, low[level][own] - pad, high[level][own] + pad),
    )
    if (distance >= best) return
    if (level === 0) best = distance
    else for (let c = 0; c < 4; c++) visit(level - 1, 2 * x + (c & 1), 2 * z + (c >> 1))
  }
  const [across, down] = patchesOf(layout, layout.top)
  for (let z = 0; z < down; z++) for (let x = 0; x < across; x++) visit(layout.top, x, z)
  return best
}

/** Lists the patches that cover the terrain as the camera needs it, or null for more than `limit`. */
export function choosePatches(
  relief: Relief,
  ranges: Ranges,
  eye: Eye,
  options: Readonly<{ clearance: number; pad: number; limit: number; protection?: Protection }>,
): readonly Patch[] | null {
  const { layout, low, high } = relief
  const { quads, spacing, refinement, top, close } = layout
  const patches: Patch[] = []
  /** Range of a negative level, which is the same everywhere. */
  const even = (level: number) => close / 2 ** (-level - 1)
  const visit = (level: number, x: number, z: number): boolean => {
    const width = quads * spacing * 2 ** level
    const cameraDistance = Math.max(
      Math.hypot(outside(eye.x, x * width, (x + 1) * width), outside(eye.z, z * width, (z + 1) * width)),
      options.clearance,
    )
    // Both distances are 1-Lipschitz, and so is their minimum. Thus the same corner ranges
    // and one-level neighbourhood guarantee apply even to two disjoint foci.
    const held = options.protection
    const distance = held
      ? Math.min(
          cameraDistance,
          Math.max(
            0,
            Math.hypot(
              outside(held.x, x * width, (x + 1) * width),
              outside(held.z, z * width, (z + 1) * width),
            ) - held.radius,
          ),
        )
      : cameraDistance
    const [across] = patchesOf(layout, Math.max(level, 0))
    if (level > -refinement) {
      const finer = level > 0 ? childrenMost(ranges.most[level - 1], across, x, z) : even(level - 1)
      if (distance < finer) {
        for (let c = 0; c < 4; c++)
          if (!visit(level - 1, 2 * x + (c & 1), 2 * z + (c >> 1))) return false
        return true
      }
    }
    if (patches.length === options.limit) return false
    const share = 2 ** Math.max(-level, 0)
    const base = Math.floor(z / share) * across + Math.floor(x / share)
    const corners = ranges.corners[level]
    const corner = z * (across + 1) + x
    const [least, most] = [low[Math.max(level, 0)][base], high[Math.max(level, 0)][base]]
    // The spline between samples may leave their range: its weights add up to 1.25 per axis.
    const over = options.pad + (level < 0 ? 0.29 * (most - least) : 0)
    patches.push({
      ...{ x, z, level },
      ranges:
        level === top
          ? [endless, endless, endless, endless]
          : level < 0
            ? [even(level), even(level), even(level), even(level)]
            : [
                corners[corner],
                corners[corner + 1],
                corners[corner + across + 1],
                corners[corner + across + 2],
              ],
      low: least - over,
      high: most + over,
    })
    return true
  }
  const [across, down] = patchesOf(layout, top)
  for (let z = 0; z < down; z++) for (let x = 0; x < across; x++) if (!visit(top, x, z)) return null
  return patches
}
