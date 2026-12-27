import type { Solid, SolidFace } from './solid.js'
import type { XYZ } from './schema.js'
import { cross, dot, faceNormal, invalidShape, minus } from './topology.js'

type Patch = {
  index: number
  loop: SolidFace['vertices']
  points: XYZ[]
  normal: XYZ
  min: number[]
  max: number[]
  span: number
}

// The CPU kernels and display fan share this domain: a single convex planar loop.
function patch(solid: Solid, face: SolidFace, index: number): Patch {
  const points = face.vertices.map((i) => solid.vertices[i])
  const min = [...points[0]]
  const max = [...points[0]]
  for (const p of points)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k])
      max[k] = Math.max(max[k], p[k])
    }
  const span = Math.hypot(...max.map((v, i) => v - min[i]))
  const normal = faceNormal(solid, face)
  const path = ['faces', index]
  const eps = span * 1e-10
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      next = (i + 1) % points.length
    if (Math.abs(dot(normal, minus(a, points[0]))) > eps) invalidShape('nonPlanarFace', path)
    const inward = cross(normal, minus(points[next], a))
    const limit = Math.hypot(...inward) * eps
    for (let j = 0; j < points.length; j++) {
      if (j === i || j === next) continue
      const distance = dot(inward, minus(points[j], a))
      if (!(distance > limit)) invalidShape(distance < -limit ? 'nonConvexFace' : 'degenerateFace', path)
    }
  }
  return { index, loop: face.vertices, points, normal, min, max, span }
}

// A coplanar convex polygon is separated when an edge of either loop has
// the other polygon entirely outside it. A shared boundary has no area.
function separated(a: Patch, b: Patch, limit: number) {
  return a.points.some((p, i) => {
    const into = cross(a.normal, minus(a.points[(i + 1) % a.points.length], p))
    const tolerance = limit * Math.hypot(...into)
    return b.points.every((q) => dot(into, minus(q, p)) <= tolerance)
  })
}

// Intersect each polygon with the other plane and compare the intervals
// along the line of intersection. Coordinates are relative to one origin.
function interval(a: Patch, b: Patch, origin: XYZ, line: XYZ, eps: number) {
  let low = Infinity,
    high = -Infinity
  const signed = a.points.map((p) => dot(b.normal, minus(p, b.points[0])))
  const project = (p: XYZ) => dot(line, minus(p, origin))
  for (let i = 0; i < a.points.length; i++) {
    const j = (i + 1) % a.points.length
    const u = signed[i],
      v = signed[j]
    let t: number
    if (Math.abs(u) <= eps) t = project(a.points[i])
    else if ((u > eps && v < -eps) || (u < -eps && v > eps)) {
      const x = project(a.points[i])
      t = x + (project(a.points[j]) - x) * (u / (u - v))
    } else continue
    low = Math.min(low, t)
    high = Math.max(high, t)
  }
  return { low, high }
}

function intersects(a: Patch, b: Patch, closed: boolean) {
  const eps = Math.max(a.span, b.span) * 1e-10
  const common = a.loop.filter((i) => b.loop.includes(i)).length
  const boundaryAllowed = common > 0 || !closed
  const direction = cross(a.normal, b.normal)
  const length = Math.hypot(...direction)
  if (length < 1e-12) {
    if (Math.abs(dot(a.normal, minus(b.points[0], a.points[0]))) > eps) return false
    const limit = boundaryAllowed ? eps : -eps
    return !separated(a, b, limit) && !separated(b, a, limit)
  }
  const line: XYZ = [direction[0] / length, direction[1] / length, direction[2] / length]
  const left = interval(a, b, a.points[0], line, eps)
  const right = interval(b, a, a.points[0], line, eps)
  const overlap = Math.min(left.high, right.high) - Math.max(left.low, right.low)
  if (overlap < -eps) return false
  if (common >= 2 || !closed) {
    // A shared edge (possibly split at a UV seam) is legal. Two opposite
    // corners on the other plane describe an intersecting diagonal instead.
    const liesOnEdge = (face: Patch, plane: Patch) => {
      const near = (p: XYZ) => Math.abs(dot(plane.normal, minus(p, plane.points[0]))) <= eps
      return face.points.some((p, i) => near(p) && near(face.points[(i + 1) % face.points.length]))
    }
    if (liesOnEdge(a, b) && liesOnEdge(b, a)) return false
  }
  return overlap > eps || !boundaryAllowed
}

export function checkIntersections(solid: Solid, closed: boolean) {
  const sorted = solid.faces.map((f, i) => patch(solid, f, i)).sort((a, b) => a.min[0] - b.min[0])
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]
      if (b.min[0] > a.max[0]) break
      if (a.max[1] < b.min[1] || b.max[1] < a.min[1] || a.max[2] < b.min[2] || b.max[2] < a.min[2])
        continue
      if (intersects(a, b, closed)) invalidShape('selfIntersection', ['faces', b.index])
    }
  }
}
