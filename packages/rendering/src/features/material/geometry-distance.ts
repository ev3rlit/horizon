import { add, cross, dot, scaleVector, subtract } from '../../scene/math'
import type { Mesh, Vec3 } from '../../scene/types'

export function xyz(data: ArrayLike<number>, i: number): Vec3 {
  return [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]
}
type Triangle = { a: Vec3; b: Vec3; c: Vec3; mid: Vec3 }
type Box = { low: Vec3; high: Vec3 } & ({ children: readonly Box[] } | { faces: readonly Triangle[] })
function partition(faces: Triangle[]): Box {
  const low: [number, number, number] = [Infinity, Infinity, Infinity],
    high: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const face of faces)
    for (const p of [face.a, face.b, face.c])
      for (let k = 0; k < 3; k++) {
        low[k] = Math.min(low[k], p[k])
        high[k] = Math.max(high[k], p[k])
      }
  if (faces.length <= 8) return { low, high, faces }
  const range = subtract(high, low)
  const axis = range.indexOf(Math.max(...range))
  faces.sort((a, b) => a.mid[axis] - b.mid[axis])
  const middle = faces.length >> 1
  return { low, high, children: [partition(faces.slice(0, middle)), partition(faces.slice(middle))] }
}
function lineDistance(p: Vec3, a: Vec3, b: Vec3) {
  const d = subtract(b, a),
    v = subtract(p, a)
  const t = Math.max(0, Math.min(1, dot(v, d) / (dot(d, d) || 1)))
  return Math.hypot(...subtract(v, scaleVector(d, t)))
}
function distance(p: Vec3, { a, b, c }: Triangle) {
  const ab = subtract(b, a),
    ac = subtract(c, a),
    ap = subtract(p, a)
  const normal = cross(ab, ac),
    area = dot(normal, normal)
  if (area > 0) {
    const u = dot(normal, cross(ap, ac)),
      v = dot(normal, cross(ab, ap))
    if (u >= 0 && v >= 0 && u + v <= area) return Math.abs(dot(ap, normal)) / Math.sqrt(area)
  }
  return Math.min(lineDistance(p, a, b), lineDistance(p, b, c), lineDistance(p, c, a))
}
function rayDistance(p: Vec3, d: Vec3, { a, b, c }: Triangle) {
  const x = subtract(b, a),
    y = subtract(c, a),
    h = cross(d, y),
    denom = dot(x, h)
  if (Math.abs(denom) < 1e-12) return Infinity
  const s = subtract(p, a),
    q = cross(s, x)
  const u = dot(s, h) / denom,
    v = dot(d, q) / denom,
    t = dot(y, q) / denom
  return u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7 && t > 1e-7 ? t : Infinity
}
function within(box: Box, p: Vec3, d: Vec3 | undefined, best: number) {
  let lo = 0,
    hi = best,
    sum = 0
  for (let axis = 0; axis < 3; axis++) {
    const a = box.low[axis] - p[axis],
      b = box.high[axis] - p[axis]
    if (!d) {
      sum += Math.max(0, a, -b) ** 2
      continue
    }
    if (Math.abs(d[axis]) < 1e-12) {
      if (a > 0 || b < 0) return false
      continue
    }
    const l = a / d[axis],
      h = b / d[axis]
    lo = Math.max(lo, Math.min(l, h))
    hi = Math.min(hi, Math.max(l, h))
    if (lo > hi) return false
  }
  return sum <= best * best
}

/** Nearest triangle in any direction, or the first positive ray hit in a supplied direction. */
export function meshDistance(mesh: Mesh) {
  const faces: Triangle[] = []
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => xyz(mesh.positions, mesh.indices[i + k]))
    faces.push({ a, b, c, mid: scaleVector(add(a, add(b, c)), 1 / 3) })
  }
  const root = partition(faces)
  return (p: Vec3, d?: Vec3, limit = Infinity) => {
    let best = limit
    const visit = (node: Box) => {
      if (!within(node, p, d, best)) return
      if ('children' in node) node.children.forEach(visit)
      else
        for (const face of node.faces)
          best = Math.min(best, d ? rayDistance(p, d, face) : distance(p, face))
    }
    visit(root)
    return best
  }
}
