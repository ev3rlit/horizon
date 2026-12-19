import { pack, Query, type Intersector } from './intersect'
import type { Triangle } from './scene'

type Node = { lo: number[]; hi: number[] } & (
  { leaf: ReturnType<typeof pack> } | { axis: number; left: Node; right: Node }
)

function build(faces: Triangle[]): Node {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  for (const { a, b, c } of faces) {
    for (let axis = 0; axis < 3; axis++) {
      lo[axis] = Math.min(lo[axis], a[axis], b[axis], c[axis])
      hi[axis] = Math.max(hi[axis], a[axis], b[axis], c[axis])
    }
  }
  if (faces.length <= 2) return { lo, hi, leaf: pack(faces) }
  let axis = 0
  for (let k = 1; k < 3; k++) if (hi[k] - lo[k] > hi[axis] - lo[axis]) axis = k
  const centroid = ({ a, b, c }: Triangle) => a[axis] + b[axis] + c[axis]
  faces.sort((a, b) => centroid(a) - centroid(b) || a.id - b.id)
  const mid = faces.length >> 1
  return { lo, hi, axis, left: build(faces.slice(0, mid)), right: build(faces.slice(mid)) }
}

function traverse(node: Node, q: Query): boolean {
  let near = q.min,
    far = q.limit
  for (let k = 0; k < 3; k++) {
    const inv = q.inverse[k],
      o = q.origin[k]
    if (!Number.isFinite(inv)) {
      if (o < node.lo[k] || o > node.hi[k]) return false
      continue
    }
    const a = (node.lo[k] - o) * inv,
      b = (node.hi[k] - o) * inv
    near = Math.max(near, Math.min(a, b))
    far = Math.min(far, Math.max(a, b))
    // Conservative slab overlap for flat boxes and edge hits.
    if (near > far * (1 + 8 * Number.EPSILON)) return false
  }
  if ('leaf' in node) return q.visit(node.leaf)
  const reverse = q.inverse[node.axis] < 0
  return traverse(reverse ? node.right : node.left, q) || traverse(reverse ? node.left : node.right, q)
}

export function bvh(faces: readonly Triangle[]): Intersector {
  const root = faces.length ? build(faces.slice()) : null
  return {
    closest(ray, tMax = Infinity, tMin = 0) {
      if (!root) return null
      const q = new Query(ray, tMax, tMin, false)
      traverse(root, q)
      return q.result()
    },
    occluded(ray, tMax, tMin = 0) {
      return root !== null && traverse(root, new Query(ray, tMax, tMin, true))
    },
  }
}
