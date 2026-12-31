import type { Vec3 } from '../types'

// Both levels use the same packed tree. Only source indices move during construction.
// A leaf has a negative first offset; interior nodes store their two child offsets.
export type Tree = {
  nodes: Float64Array
  keys: Uint32Array
  stack: Uint32Array
}

export function buildTree(
  count: number,
  box: (key: number, bounds: Float64Array, at: number) => void,
): Tree {
  const bounds = new Float64Array(count * 6)
  const keys = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    keys[i] = i
    box(i, bounds, i * 6)
  }
  // With a minimum 1:2 split and leaf size 8, each non-root leaf has at least three entries.
  const nodes = new Float64Array(8 * Math.max(1, 2 * Math.ceil(count / 3)))
  let used = 0
  const center = (k: number, axis: number) => bounds[k * 6 + axis] + bounds[k * 6 + axis + 3]
  const swap = (a: number, b: number) => {
    const key = keys[a]
    keys[a] = keys[b]
    keys[b] = key
  }
  function median(start: number, end: number, axis: number) {
    const mid = (start + end) >>> 1
    let l = start,
      r = end - 1
    while (l < r) {
      let i = l,
        j = r
      const pivot = center(keys[(l + r) >>> 1], axis)
      while (i <= j) {
        while (center(keys[i], axis) < pivot) i++
        while (center(keys[j], axis) > pivot) j--
        if (i <= j) swap(i++, j--)
      }
      if (mid <= j) r = j
      else if (mid >= i) l = i
      else break
    }
    return mid
  }
  function node(start: number, end: number): number {
    const at = used
    used += 8
    let x = Infinity,
      y = Infinity,
      z = Infinity,
      X = -Infinity,
      Y = -Infinity,
      Z = -Infinity
    for (let i = start; i < end; i++) {
      const k = keys[i] * 6
      x = Math.min(x, bounds[k])
      y = Math.min(y, bounds[k + 1])
      z = Math.min(z, bounds[k + 2])
      X = Math.max(X, bounds[k + 3])
      Y = Math.max(Y, bounds[k + 4])
      Z = Math.max(Z, bounds[k + 5])
    }
    nodes[at] = x
    nodes[at + 1] = y
    nodes[at + 2] = z
    nodes[at + 3] = X
    nodes[at + 4] = Y
    nodes[at + 5] = Z
    const n = end - start
    if (n <= 8) {
      nodes[at + 6] = ~start
      nodes[at + 7] = end
    } else {
      const axis = X - x >= Y - y && X - x >= Z - z ? 0 : Y - y >= Z - z ? 1 : 2
      const cut = nodes[at + axis] + nodes[at + axis + 3]
      let mid = start
      for (let i = start; i < end; i++) if (center(keys[i], axis) < cut) swap(mid++, i)
      if (3 * Math.min(mid - start, end - mid) < n) mid = median(start, end, axis)
      nodes[at + 6] = node(start, mid)
      nodes[at + 7] = node(mid, end)
    }
    return at
  }
  if (count) node(0, count)
  return { nodes: nodes.subarray(0, used), keys, stack: new Uint32Array(64) }
}

// Work in ray parameter space so that inverse non-uniform scaling does not change the hit order.
function entry(nodes: Float64Array, at: number, o: Vec3, inv: Vec3, lo: number, hi: number) {
  for (let i = 0; i < 3; i++) {
    const a = nodes[at + i] - o[i],
      b = nodes[at + i + 3] - o[i]
    const r = inv[i]
    if (!Number.isFinite(r)) {
      if (a > 0 || b < 0) return Infinity
    } else {
      lo = Math.max(lo, (r < 0 ? b : a) * r)
      hi = Math.min(hi, (r < 0 ? a : b) * r)
      if (lo > hi) return Infinity
    }
  }
  return lo
}

/** Traverse in near-first order. A leaf can shorten the remaining interval. */
export function visit(
  tree: Tree,
  o: Vec3,
  d: Vec3,
  min: number,
  max: number,
  leaf: (id: number, until: number) => number,
) {
  const { nodes, stack, keys } = tree
  const inv: Vec3 = [1 / d[0], 1 / d[1], 1 / d[2]]
  if (!keys.length || entry(nodes, 0, o, inv, min, max) === Infinity) return max
  let sp = 0,
    at = 0
  for (;;) {
    const left = nodes[at + 6],
      right = nodes[at + 7]
    if (left < 0) {
      for (let i = ~left; i < right; i++) max = leaf(keys[i], max)
    } else {
      const a = entry(nodes, left, o, inv, min, max)
      const b = entry(nodes, right, o, inv, min, max)
      if (a !== Infinity || b !== Infinity) {
        if (a !== Infinity && b !== Infinity) stack[sp++] = a < b ? right : left
        at = a < b ? left : right
        continue
      }
    }
    do {
      if (!sp) return max
      at = stack[--sp]
    } while (entry(nodes, at, o, inv, min, max) === Infinity)
  }
}
