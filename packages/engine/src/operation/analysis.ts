/** Measure and validate indexed model surfaces in their current coordinate frame. @module */
import {
  add,
  cross,
  dot,
  geometry,
  mul,
  reject,
  sub,
  unit,
  vector,
  type Geometry,
  type Vector,
} from '../geometry/index.js'
import { firstContact, surfaceDistance } from '../modeling/geometry-contact.js'
import { checkShells, contains as inside, inspectManifold, validateSolid } from '../modeling/quality.js'
import type { XYZ } from '../modeling/schema.js'
import { solidVolume } from '../modeling/topology.js'
import { EngineFault, type SourcePath } from '../result.js'
import { triangles } from './analysis-solid.js'
import { kernel } from './kernel.js'

const k = kernel('analysis')

function closedSolid(g: Geometry) {
  const s = triangles(g)
  validateSolid(s)
  return s
}

/** Bounds of all points including unreferenced points, in the geometry's own space. */
export const bounds = k.define('bounds', (g: Geometry) => geometry.bounds(g))
/** Midpoint of the axis-aligned bounding box. */
export const center = k.define('center', (g: Geometry) => {
  const { min, max } = geometry.bounds(g)
  return add(mul(min, 0.5), mul(max, 0.5))
})

// Integrate triangle areas in an origin-relative frame to preserve small offsets.
function measure(g: Geometry) {
  if (!g.faceKeys.length) reject('geometry.empty')
  const origin = g.positions[g.corners[0]]
  let sum = 0,
    moment = [0, 0, 0]
  for (let f = 0; f < g.faceKeys.length; f++) {
    const { a, b, c, u, v } = geometry.triangle(g, f)
    const weight = Math.hypot(...cross(u, v)) / 2
    if (!(weight > 0 && Number.isFinite(weight))) reject('geometry.degenerateFace', f)
    sum += weight
    const offset = add(add(sub(a, origin), sub(b, origin)), sub(c, origin))
    moment = add(moment, mul(offset, weight / 3))
  }
  return { sum, moment, origin }
}
/** Sum the unsigned areas of all indexed triangles, including open sheets. */
export const area = k.define('area', (g: Geometry) => measure(g).sum)
/** Area-weighted centroid of the surface. This measure also applies to open sheets. */
export const centroid = k.define('centroid', (g: Geometry) => {
  const { sum, moment, origin } = measure(g)
  return vector(add(origin, mul(moment, 1 / sum)))
})
/** Enclosed volume of closed oriented manifolds. Cavity shells subtract from the total. */
export const volume = k.define('volume', (g: Geometry) => solidVolume(closedSolid(g)))

type Hit = ReturnType<typeof geometry.follow> & {
  anchor: ReturnType<typeof geometry.anchor>
  distance: number
}
// Project onto the plane, then onto the three segments if the projection
// lies outside. Keep source-order ties so a shared edge has a stable anchor.
function nearest(g: Geometry, point: Vector): Hit {
  vector(point)
  let best = Infinity,
    face = -1,
    bary: Vector = []
  const visit = (i: number, a: Vector, u: Vector, v: Vector, x: number, y: number) => {
    const offset = add(sub(a, point), add(mul(u, x), mul(v, y)))
    const distance = Math.hypot(...offset)
    if (distance < best) {
      best = distance
      face = i
      bary = [1 - (x + y), x, y]
    }
  }
  for (let i = 0; i < g.faceKeys.length; i++) {
    const { a, b, c, u, v } = geometry.triangle(g, i)
    const n = cross(u, v),
      den = dot(n, n)
    if (!(den > 0 && Number.isFinite(den))) reject('geometry.degenerateFace', i)
    const q = sub(point, a)
    const x = dot(cross(q, v), n) / den,
      y = dot(cross(u, q), n) / den
    if (x >= 0 && y >= 0 && x + y <= 1) {
      visit(i, a, u, v, x, y)
      continue
    }
    const along = (p: Vector, d: Vector) => Math.max(0, Math.min(1, dot(p, d) / dot(d, d)))
    visit(i, a, u, v, along(q, u), 0)
    visit(i, a, u, v, 0, along(q, v))
    const t = along(sub(point, b), sub(c, b))
    visit(i, a, u, v, 1 - t, t)
  }
  if (face < 0) reject('geometry.empty')
  const anchor = geometry.anchor(face, bary, 0, g)
  return { ...geometry.follow(anchor, g), anchor, distance: best }
}
/** Closest point on any triangle, with unsigned distance and a reusable source anchor. */
export const closestPoint = k.define('closestPoint', nearest)
/** Minimum unsigned clearance between a surface and a point or a second surface in the same space. */
export const distance = k.define('distance', (g: Geometry, target: Vector | Geometry) => {
  if (!('positions' in target)) return nearest(g, target).distance
  if (g.space !== target.space) reject('geometry.space')
  return surfaceDistance(triangles(g), triangles(target))
})
/** Test closed-solid membership by winding. Points on the boundary count as inside. */
export const contains = k.define('contains', (g: Geometry, point: Vector) => {
  const solid = closedSolid(g)
  // Use the local face size. Another shell or a loose point may be far away.
  const hit = nearest(g, point)
  const { u, v } = geometry.triangle(g, g.faceKeys.indexOf(hit.face))
  const eps = Math.max(Math.hypot(...u), Math.hypot(...v)) * 1e-10
  return hit.distance <= eps || inside(solid, point as XYZ)
})
/** Test surface contact, including touching and coplanar overlap. One closed shell nested strictly inside another does not touch it. */
export const intersect = k.define('intersect', (a: Geometry, b: Geometry) => {
  if (a.space !== b.space) reject('geometry.space')
  return !!firstContact(triangles(a), true, triangles(b))
})
/** First forward triangle hit and source anchor, or null for a miss. */
export const raycast = k.define(
  'raycast',
  (g: Geometry, origin: Vector, direction: Vector): Hit | null =>
    geometry.raycast(origin, direction, g) ?? null,
)
/** Resolve source-order barycentric weights on a face key or zero-based face index. */
export const samplePosition = k.define(
  'samplePosition',
  (g: Geometry, face: string | number, bary: Vector) =>
    geometry.follow(geometry.anchor(face, bary, 0, g), g).position,
)
/** Normalize interpolated corner normals or use the oriented geometric normal if absent. */
export const sampleNormal = k.define(
  'sampleNormal',
  (g: Geometry, face: string | number, bary: Vector) => {
    const anchor = geometry.anchor(face, bary, 0, g)
    if (!g.normals) return geometry.follow(anchor, g).normal
    const n = 3 * (typeof face === 'number' ? face : g.faceKeys.indexOf(face))
    return unit(
      g.normals.slice(n, n + 3).reduce<number[]>((sum, v, i) => add(sum, mul(v, bary[i])), [0, 0, 0]),
    )
  },
)

type Validation = {
  valid: boolean
  manifold: boolean
  closed: boolean
  selfIntersection: boolean | null
  code: string | null
  path: SourcePath
}
function diagnose(g: Geometry): Validation {
  let closed = false,
    manifold = false,
    selfIntersection: boolean | null = null
  try {
    // Revalidate the input structure when inspecting a literal or a document
    // loaded from storage. Keep the original sample's winding for analysis.
    if (
      !g ||
      !Array.isArray(g.positions) ||
      !Array.isArray(g.corners) ||
      !Array.isArray(g.faceKeys) ||
      !Array.isArray(g.winding)
    )
      reject('geometry.structure')
    geometry.create(g)
    const solid = triangles(g)
    const topology = inspectManifold(solid)
    closed = topology.closed
    manifold = true
    const contact = firstContact(solid, true)
    selfIntersection = !!contact
    if (contact) reject('model.selfIntersection', 'faces', contact[1])
    if (closed) checkShells(solid, topology.shells)
    return { valid: true, manifold, closed, selfIntersection, code: null, path: [] }
  } catch (e) {
    if (!(e instanceof EngineFault)) throw e
    return { valid: false, manifold, closed, selfIntersection, code: e.data.code, path: e.data.path }
  }
}
/** Report validity and the first failed check. Open sheets are permitted. An unchecked contact test returns null. */
export const validate = k.define('validate', diagnose)
/** Check edge incidence, winding consistency and connected vertex fans, allowing manifold boundaries. */
export const checkManifold = k.define('checkManifold', (g: Geometry) => {
  try {
    inspectManifold(triangles(g))
    return true
  } catch (e) {
    if (!(e instanceof EngineFault)) throw e
    return false
  }
})
/** Return true for a contact between triangles beyond their shared source vertices and edges. */
export const checkSelfIntersection = k.define(
  'checkSelfIntersection',
  (g: Geometry) => !!firstContact(triangles(g), true),
)
export const analysisPorts = k.ports
