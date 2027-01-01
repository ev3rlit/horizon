import { mergePairs, moments } from '../math/moments.js'
import { histogram, mergeHistogram } from '../math/distribution.js'
import { components, type ComponentOptions } from '../math/neighborhood.js'
import { validate, indexAt, type Grid, type Point2 } from '../math/grid.js'
import { reject } from './source.js'
import { tiles, volume, type Box } from './windows.js'

type Summary = { sums: ReturnType<typeof mergePairs>; histogram: ReturnType<typeof histogram> }

/** Merge raw population data. Normalized densities cannot replace tile masses. */
export function merge(a: Summary, b: Summary): Summary {
  return { sums: mergePairs(a.sums, b.sums), histogram: mergeHistogram(a.histogram, b.histogram) }
}

/** Measure one disjoint tile. Use the same population and bin kernels as a complete CPU read. */
export function summarize(g: Grid, edges: readonly number[]): Summary {
  return { sums: moments(g), histogram: histogram(g, edges) }
}

export type Change = {
  readonly revision: string
  readonly parent?: string
  readonly regions?: readonly Box[]
  readonly maskRevision?: string
}
type Dependency = 'cells' | 'rank' | 'fourier' | 'connectivity'

/** Only an immediate, precise edit can replace individual leaves. */
export function scope(
  previous: Pick<Change, 'revision' | 'maskRevision'> | undefined,
  change: Change,
  dependency: Dependency,
) {
  if (!change.revision || change.parent === change.revision) reject('revisionConflict')
  if (!previous) return 'first'
  if (change.parent !== previous.revision) return 'branch'
  if (!change.regions?.length) return 'expired'
  if (change.maskRevision !== previous.maskRevision) return 'mask'
  return dependency === 'cells' ? 'local' : dependency
}
function overlap(a: Box, b: Box) {
  return a[0].every((x, d) => x < b[1][d] && b[0][d] < a[1][d])
}
function subgrid(g: Grid, box: Box) {
  const [[x, y], [right, bottom]] = box
  const width = right - x,
    height = bottom - y
  const at = (i: number) => (y + Math.floor(i / width)) * g.width + x + (i % width)
  const size = { length: width * height }
  return {
    width,
    height,
    values: Float64Array.from(size, (_, i) => g.values[at(i)]),
    ...(g.mask && { mask: Uint8Array.from(size, (_, i) => g.mask![at(i)]) }),
    ...(g.weight && { weight: Float64Array.from(size, (_, i) => g.weight![at(i)]) }),
  }
}

/** Replace disjoint leaves in stable row-major order. Inputs are immutable snapshots with a trusted change list. */
export function tree(shape: Point2, tile: Point2, edges: readonly number[]) {
  const [width, height] = shape
  const owned = tiles(
    [
      [0, 0],
      [width, height],
    ],
    tile,
  )
  const bins = edges.slice()
  const first = 2 ** Math.ceil(Math.log2(owned.length))
  let previous: Pick<Change, 'revision' | 'maskRevision'> | undefined
  let previousMask = false,
    previousWeight = false
  let current: Summary[] = []
  function update(input: Grid, change: Change) {
    if (input.width !== width || input.height !== height) reject('incompatible')
    let reason = scope(previous, change, 'cells')
    if (
      reason === 'local' &&
      (previousMask !== !!input.mask ||
        previousWeight !== !!input.weight ||
        ((input.mask || input.weight) && !change.maskRevision))
    )
      reason = 'mask'
    if (reason === 'local') {
      for (const box of change.regions!) {
        volume(box)
        if (box[0].length !== 2 || box[0].some((x) => x < 0) || box[1][0] > width || box[1][1] > height)
          reject('invalidGrid')
      }
    }
    validate(input)
    const next = reason === 'local' ? current.slice() : []
    const leaves: number[] = [],
      parents = new Set<number>()
    for (const [i, box] of owned.entries()) {
      if (reason === 'local' && !change.regions!.some((r) => overlap(r, box))) continue
      leaves.push(i)
      next[first + i] = summarize(subgrid(input, box), bins)
      for (let p = Math.floor((first + i) / 2); p > 0; p = Math.floor(p / 2)) parents.add(p)
    }
    const ancestors = [...parents].sort((a, b) => b - a)
    for (const p of ancestors) {
      const left = next[2 * p],
        right = next[2 * p + 1]
      next[p] = right ? merge(left, right) : left
    }
    current = next
    previous = { revision: change.revision, maskRevision: change.maskRevision }
    previousMask = !!input.mask
    previousWeight = !!input.weight
    return { reason, leaves, ancestors, summary: structuredClone(current[1]) }
  }
  return { update }
}

/** Union tile-local labels over every crossing edge, diagonal and periodic seam. Deletions use a full relabel. */
export function tiledComponents(input: Grid, cut: number, size: Point2, options: ComponentOptions = {}) {
  const n = validate(input)
  const { width, height } = input
  const labels = new Int32Array(n).fill(-1)
  const parents = new Map<number, number>()
  const { repeat = false, connectivity = 4, below = false } = options
  for (const box of tiles(
    [
      [0, 0],
      [width, height],
    ],
    size,
  )) {
    const [[x, y]] = box
    const tile = subgrid(input, box)
    const local = components(tile, cut, { connectivity, below })
    const global = (i: number) => (Math.floor(i / tile.width) + y) * width + (i % tile.width) + x
    for (const id of local.ids) parents.set(global(id), global(id))
    for (const [index, id] of local.labels.entries()) if (id >= 0) labels[global(index)] = global(id)
  }
  function root(id: number) {
    let p = id
    while (parents.get(p) !== p) p = parents.get(p)!
    parents.set(id, p)
    return p
  }
  const forward =
    connectivity === 4
      ? [
          [1, 0],
          [0, 1],
        ]
      : [
          [1, 0],
          [0, 1],
          [1, 1],
          [-1, 1],
        ]
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) continue
    const x = i % width,
      y = Math.floor(i / width)
    for (const [dx, dy] of forward) {
      const u = x + dx,
        v = y + dy
      if (
        Math.floor(u / size[0]) === Math.floor(x / size[0]) &&
        Math.floor(v / size[1]) === Math.floor(y / size[1]) &&
        u < width &&
        v < height
      )
        continue
      const j = indexAt(input, u, v, repeat ? 'repeat' : 'valid')
      if (j < 0 || labels[j] < 0) continue
      const a = root(labels[i]),
        b = root(labels[j])
      if (a !== b) parents.set(Math.max(a, b), Math.min(a, b))
    }
  }
  const sizes = new Map<number, number>()
  for (let i = 0; i < n; i++)
    if (labels[i] >= 0) {
      const id = (labels[i] = root(labels[i]))
      sizes.set(id, (sizes.get(id) ?? 0) + 1)
    }
  return { ids: [...sizes.keys()], sizes: [...sizes.values()], count: sizes.size, labels }
}
