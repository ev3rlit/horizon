/** TLAS layout is a device choice. Mesh trees and source instance indices do not change. */
import { fail } from '../../ir/fault'
import { instanceTree } from '../../offline/geometry'
import type { Tree } from '../../offline/geometry/tree'
import { add, rotate } from '../../scene/math'

export type Partition = Readonly<{ split: 'midpoint' | 'sah' | 'weighted-sah'; leaf: 2 | 8 }>
export function partition({ split = 'weighted-sah', leaf = 2 }: Partial<Partition> = {}): Partition {
  if (
    (split !== 'midpoint' && split !== 'sah' && split !== 'weighted-sah') ||
    (leaf !== 2 && leaf !== 8)
  )
    fail('trace.policy', ['packing', 'partition'], 'Unknown instance partition')
  return Object.freeze({ split, leaf })
}
type Placements = Parameters<typeof instanceTree>[0]
const bins = 16
function clear(a: Float64Array, at: number) {
  a[at] = a[at + 1] = a[at + 2] = Infinity
  a[at + 3] = a[at + 4] = a[at + 5] = -Infinity
}
function include(a: Float64Array, at: number, b: Float64Array, k: number) {
  for (let i = 0; i < 3; i++) {
    a[at + i] = Math.min(a[at + i], b[k + i])
    a[at + i + 3] = Math.max(a[at + i + 3], b[k + i + 3])
  }
}
function area(a: Float64Array, at = 0) {
  const x = a[at + 3] - a[at],
    y = a[at + 4] - a[at + 1],
    z = a[at + 5] - a[at + 2]
  return x * y + y * z + z * x
}

// Sum the expected number of child and triangle tests below an instance.
// The projected areas are linear in (sx*sy, sy*sz, sz*sx). One reduction per
// unique mesh therefore also covers non-uniform and mirrored instances.
type Areas = readonly [number, number, number]
function instanceWork(placed: Placements) {
  const cache = new Map<Tree, Areas>()
  return Float64Array.from(placed, ({ tree, scale }) => {
    const a = tree.nodes
    let costs = cache.get(tree)
    if (!costs) {
      let xy = 0,
        yz = 0,
        zx = 0
      for (let k = 0; k < a.length; k += 8) {
        const x = a[k + 3] - a[k],
          y = a[k + 4] - a[k + 1],
          z = a[k + 5] - a[k + 2]
        const work = a[k + 6] < 0 ? a[k + 7] - ~a[k + 6] : 2
        xy += work * x * y
        yz += work * y * z
        zx += work * z * x
      }
      costs = [xy, yz, zx]
      cache.set(tree, costs)
    }
    const sx = Math.abs(scale[0]),
      sy = Math.abs(scale[1]),
      sz = Math.abs(scale[2])
    const x = (a[3] - a[0]) * sx,
      y = (a[4] - a[1]) * sy,
      z = (a[5] - a[2]) * sz
    const root = x * y + y * z + z * x
    const expected = (costs[0] * sx * sy + costs[1] * sy * sz + costs[2] * sz * sx) / root
    // One root test is unconditional. Degenerate boxes cannot hide other work.
    return Number.isFinite(expected) ? 1 + expected : 1
  })
}

export function placementTree(placed: Placements, { split, leaf }: Partition): Tree {
  if (split === 'midpoint' && leaf === 8) return instanceTree(placed)
  const count = placed.length
  const bounds = new Float64Array(6 * count),
    keys = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    const { tree, scale, rotation, position } = placed[i],
      b = tree.nodes,
      at = i * 6
    keys[i] = i
    clear(bounds, at)
    // Same eight transformed mesh corners and outward rounding as the CPU reference.
    for (let mask = 0; mask < 8; mask++) {
      const v = add(
        position,
        rotate(rotation, [
          b[mask & 1 ? 3 : 0] * scale[0],
          b[mask & 2 ? 4 : 1] * scale[1],
          b[mask & 4 ? 5 : 2] * scale[2],
        ]),
      )
      for (let j = 0; j < 3; j++) {
        const d = 4 * Number.EPSILON * Math.max(1, Math.abs(v[j]))
        bounds[at + j] = Math.min(bounds[at + j], v[j] - d)
        bounds[at + 3 + j] = Math.max(bounds[at + 3 + j], v[j] + d)
      }
    }
  }
  const work = split === 'weighted-sah' ? instanceWork(placed) : undefined
  // Concentric meshes can have identical centroids and radically different
  // costs. The fourth ordering separates their extents without splitting a mesh.
  const coordinate = (id: number, axis: number) =>
    axis === 3 ? area(bounds, 6 * id) : bounds[6 * id + axis] + bounds[6 * id + axis + 3]
  // One scratch table per build. Prefix/suffix scans evaluate all 15 cuts in O(n + bins).
  const sizes = new Uint32Array(bins),
    boxes = new Float64Array(6 * bins)
  const weights = new Float64Array(bins),
    costs = new Float64Array(bins),
    union = new Float64Array(6)
  function choose(begin: number, end: number, maxCost: number) {
    let best = maxCost,
      axis = -1,
      cut = 0
    const n = end - begin
    for (let a = 0; a < (work ? 4 : 3); a++) {
      let lo = Infinity,
        hi = -Infinity
      for (let i = begin; i < end; i++) {
        const v = coordinate(keys[i], a)
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      }
      if (!(lo < hi)) continue
      sizes.fill(0)
      weights.fill(0)
      for (let j = 0; j < bins; j++) clear(boxes, 6 * j)
      for (let i = begin; i < end; i++) {
        const id = keys[i]
        const j = Math.min(bins - 1, Math.floor(((coordinate(id, a) - lo) * bins) / (hi - lo)))
        sizes[j]++
        weights[j] += work?.[id] ?? 1
        include(boxes, 6 * j, bounds, 6 * id)
      }
      clear(union, 0)
      let left = 0,
        costLeft = 0
      for (let j = 0; j < bins - 1; j++) {
        left += sizes[j]
        costLeft += weights[j]
        include(union, 0, boxes, 6 * j)
        const allowed = work ? left > 0 && left < n : Math.min(left, n - left) * 6 >= n
        costs[j] = allowed ? costLeft * area(union) : Infinity
      }
      clear(union, 0)
      let right = 0
      for (let j = bins - 1; j > 0; j--) {
        right += weights[j]
        include(union, 0, boxes, 6 * j)
        if (right) costs[j - 1] += right * area(union)
      }
      // Strict comparisons in axis then cut order make ties deterministic.
      for (let j = 0; j < bins - 1; j++)
        if (costs[j] < best) {
          best = costs[j]
          axis = a
          cut = lo + ((hi - lo) * (j + 1)) / bins
        }
    }
    return { axis, cut }
  }

  const nodes = new Float64Array(8 * Math.max(0, 2 * count - 1))
  let used = 0
  function node(begin: number, end: number, depth: number): number {
    const at = used,
      n = end - begin
    used += 8
    clear(nodes, at)
    let sum = 0
    for (let i = begin; i < end; i++) {
      include(nodes, at, bounds, keys[i] * 6)
      if (work) sum += work[keys[i]]
    }
    // A leaf is a capacity, not a mandate to enter a costly neighbour.
    // Splitting charges two child box tests for every ray reaching this parent.
    const limit = n <= leaf ? area(nodes, at) * (sum - 2) : Infinity
    const choice =
      (work && n > 1 && depth < 31) || (split === 'sah' && n > leaf && n > 3)
        ? choose(begin, end, limit)
        : { axis: -1, cut: 0 }
    if (n <= leaf && choice.axis < 0) {
      nodes[at + 6] = ~begin
      nodes[at + 7] = end
      return at
    }
    const span = (a: number) => nodes[at + a + 3] - nodes[at + a]
    const longest = span(0) >= span(1) && span(0) >= span(2) ? 0 : span(1) >= span(2) ? 1 : 2
    const fallback = choice.axis < 0
    const axis = fallback ? longest : choice.axis
    const cut = fallback ? nodes[at + axis] + nodes[at + axis + 3] : choice.cut
    let mid = begin
    for (let i = begin; i < end; i++)
      if (coordinate(keys[i], axis) < cut) {
        const id = keys[i]
        keys[i] = keys[mid]
        keys[mid++] = id
      }
    // Degenerate centroids, rounding at a bin boundary, or a skewed tree close
    // to the 31-level device limit all fall back to a balanced, total order.
    const larger = Math.max(mid - begin, end - mid)
    if (
      (work && !fallback ? larger === n : Math.min(mid - begin, end - mid) * (fallback ? 3 : 6) < n) ||
      depth + 1 + Math.ceil(Math.log2(larger / leaf)) > 31
    ) {
      keys.subarray(begin, end).sort((a, b) => coordinate(a, axis) - coordinate(b, axis) || a - b)
      mid = (begin + end) >>> 1
    }
    nodes[at + 6] = node(begin, mid, depth + 1)
    nodes[at + 7] = node(mid, end, depth + 1)
    return at
  }
  if (count) node(0, count, 1)
  return { nodes: nodes.subarray(0, used), keys, stack: new Uint32Array(64) }
}
