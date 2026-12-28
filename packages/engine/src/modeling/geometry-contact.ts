import type { Solid, SolidFace } from './solid.js'
import type { XYZ } from './schema.js'
import { cross, dot, faceNormal, invalidShape, minus, times } from './topology.js'

type Patch = {
  index: number
  side: 0 | 1
  loop: SolidFace['vertices']
  points: XYZ[]
  normal: XYZ
  min: number[]
  max: number[]
  span: number
}

// The CPU kernels and display fan share this domain: a single convex planar loop.
function patch(solid: Solid, face: SolidFace, index: number, side: 0 | 1): Patch {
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
  return { index, side, loop: face.vertices, points, normal, min, max, span }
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
  const common = a.side === b.side ? a.loop.filter((i) => b.loop.includes(i)).length : 0
  const boundaryAllowed = common > 0 || !closed
  const direction = cross(a.normal, b.normal)
  const length = Math.hypot(...direction)
  const withinPlane = (face: Patch, plane: Patch) =>
    face.points.every((p) => Math.abs(dot(plane.normal, minus(p, plane.points[0]))) <= eps)
  if (length < 1e-12 || (withinPlane(a, b) && withinPlane(b, a))) {
    if (Math.abs(dot(a.normal, minus(b.points[0], a.points[0]))) > eps) return false
    const limit = boundaryAllowed ? eps : -eps
    return !separated(a, b, limit) && !separated(b, a, limit)
  }
  const line: XYZ = [direction[0] / length, direction[1] / length, direction[2] / length]
  // A plane distance d corresponds to d/sin(angle) in the other face.
  // A fixed snap distance can collapse an entire nearly planar triangle
  // onto the intersection line, especially around a shared cap vertex.
  const planeEps = eps * length + Math.max(a.span, b.span) * Number.EPSILON * 8
  const left = interval(a, b, a.points[0], line, planeEps)
  const right = interval(b, a, a.points[0], line, planeEps)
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

// A closest pair on two disjoint convex patches either includes a vertex
// or lies in the interior of two skew segments. Handle parallel edges via endpoints.
function fromVertices(a: Patch, b: Patch) {
  let best = Infinity
  for (const p of a.points) {
    let inside = true
    for (let j = 0; j < b.points.length; j++) {
      const q = b.points[j],
        edge = minus(b.points[(j + 1) % b.points.length], q)
      const delta = minus(p, q)
      if (dot(cross(b.normal, edge), delta) < 0) inside = false
      const t = Math.max(0, Math.min(1, dot(delta, edge) / dot(edge, edge)))
      best = Math.min(best, Math.hypot(...minus(delta, times(edge, t))))
    }
    if (inside) best = Math.min(best, Math.abs(dot(b.normal, minus(p, b.points[0]))))
  }
  return best
}

function separation(a: Patch, b: Patch) {
  let best = Math.min(fromVertices(a, b), fromVertices(b, a))
  for (let i = 0; i < a.points.length; i++) {
    const p = a.points[i],
      u = minus(a.points[(i + 1) % a.points.length], p)
    for (let j = 0; j < b.points.length; j++) {
      const q = b.points[j],
        v = minus(b.points[(j + 1) % b.points.length], q)
      const n = cross(u, v),
        den = dot(n, n)
      if (!den) continue
      const delta = minus(q, p)
      const s = dot(cross(delta, v), n) / den,
        t = dot(cross(delta, u), n) / den
      if (s > 0 && s < 1 && t > 0 && t < 1)
        best = Math.min(best, Math.abs(dot(delta, n)) / Math.sqrt(den))
    }
  }
  return best
}

function sweep(solid: Solid, closed: boolean, other: Solid | undefined, measure: boolean) {
  let gap = measure ? Infinity : 0
  const sorted = solid.faces.map((f, i) => patch(solid, f, i, 0))
  other?.faces.forEach((face, i) => sorted.push(patch(other, face, i, 1)))
  sorted.sort((a, b) => a.min[0] - b.min[0])
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]
      if (b.min[0] - a.max[0] > gap) break
      if (other && a.side === b.side) continue
      const lower = Math.max(
        b.min[0] - a.max[0],
        b.min[1] - a.max[1],
        a.min[1] - b.max[1],
        b.min[2] - a.max[2],
        a.min[2] - b.max[2],
      )
      if (lower > gap) continue
      if (lower <= 0 && intersects(a, b, closed)) {
        const indices = a.side === 0 ? [a.index, b.index] : [b.index, a.index]
        return { gap: 0, indices }
      }
      if (measure && lower < gap) gap = Math.min(gap, separation(a, b))
    }
  }
  return { gap, indices: undefined }
}

/** Sweep either one surface for self contacts or two surfaces with independent vertex indices. */
export function firstContact(solid: Solid, closed: boolean, other?: Solid) {
  return sweep(solid, closed, other, false).indices
}

/** Shortest surface-to-surface distance including contacts, in the shared coordinate frame. */
export function surfaceDistance(a: Solid, b: Solid) {
  return sweep(a, true, b, true).gap
}

export function checkIntersections(solid: Solid, closed: boolean) {
  const contact = firstContact(solid, closed)
  if (contact) invalidShape('selfIntersection', ['faces', contact[1]])
}
