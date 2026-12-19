import type { Point } from './physics.js'

/** Conservative bounds in the same world coordinates as the narrow phase. */
type Box = { min: Point; max: Point }
type Item<T> = Box & { value: T }
type Node<T> = Box & ({ left: Node<T>; right: Node<T> } | { items: Item<T>[] })

function build<T>(items: Item<T>[]): Node<T> {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  // Split on centroid spread. A coordinate supplied by a live signal may
  // have a very wide conservative interval shared by the entire layer.
  const low = [...min],
    high = [...max]
  for (const item of items) {
    for (let axis = 0; axis < 3; axis++) {
      const middle = item.min[axis] + item.max[axis]
      low[axis] = Math.min(low[axis], middle)
      high[axis] = Math.max(high[axis], middle)
      min[axis] = Math.min(min[axis], item.min[axis])
      max[axis] = Math.max(max[axis], item.max[axis])
    }
  }
  if (items.length <= 6) return { min, max, items }
  let axis = 0
  for (let i = 1; i < 3; i++) if (high[i] - low[i] > high[axis] - low[axis]) axis = i
  const midpoint = (item: Box) => item.min[axis] + item.max[axis]
  items.sort((a, b) => midpoint(a) - midpoint(b))
  const half = items.length >>> 1
  return { min, max, left: build(items.slice(0, half)), right: build(items.slice(half)) }
}

/** Return a lower bound on the hit fraction. Round outwards to retain
 * endpoint and tangent contact, including motion along a box face. */
function entry(box: Box, from: Point, to: Point, radius: number) {
  let lo = 0,
    hi = 1
  for (let axis = 0; axis < 3; axis++) {
    const start = from[axis],
      end = to[axis],
      d = end - start
    const margin =
      radius +
      8 *
        Number.EPSILON *
        Math.max(
          1,
          Math.abs(start),
          Math.abs(end),
          Math.abs(box.min[axis]),
          Math.abs(box.max[axis]),
          radius,
        )
    const lower = box.min[axis] - margin,
      upper = box.max[axis] + margin
    if (d === 0) {
      if (start < lower || start > upper) return Infinity
      continue
    }
    const a = (lower - start) / d,
      b = (upper - start) / d
    lo = Math.max(lo, Math.min(a, b))
    hi = Math.min(hi, Math.max(a, b))
    if (lo > hi) return Infinity
  }
  return lo
}

/** A static hierarchy over conservative motion bounds. Query order is
 * deliberately unspecified. Select ties by stable IDs in the narrow phase. */
export function segmentIndex<T>(items: Item<T>[]) {
  const root = build(items.slice())
  return (from: Point, to: Point, radius: number, inspect: (item: T, earliest: number) => void) => {
    function search(node: Node<T>) {
      if (entry(node, from, to, radius) === Infinity) return
      if ('items' in node) {
        for (const item of node.items) {
          const first = entry(item, from, to, radius)
          if (first !== Infinity) inspect(item.value, first)
        }
      } else {
        search(node.left)
        search(node.right)
      }
    }
    search(root)
  }
}
