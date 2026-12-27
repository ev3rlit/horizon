/** Declarative edits on indexed triangle geometry. Distances use source units and angles use radians.
 * @module */
import { add, bounds, mul, reject, type Geometry, type Vector } from '../geometry/index.js'
import { kernel, type Argument } from './kernel.js'
import { boxEdges, editFace } from './modifier-faces.js'
import {
  deformMesh,
  moved,
  pointNormals,
  positive,
  smoothMesh,
  solidifyMesh,
  subdivideMesh,
  weldMesh,
} from './modifier-mesh.js'

const k = kernel('modifier')
export const modifierPorts = k.ports
type Mesh = Argument<Geometry>
type Numeric = Argument<number>

/** Cut the twelve edges of a triangulated rectangular box at equal distances. */
export const bevel = k.define('bevel', (g: Geometry, distance: number) => boxEdges(g, distance, 1))
/** Form a straight chamfer using the single-band box bevel. */
export const chamfer = bevel
const roundEdges = k.define('fillet', boxEdges)
/** Round a rectangular box with cylindrical strips and spherical corners. One segment gives a flat bevel. */
export function fillet(mesh: Mesh, radius: Numeric, segments: Numeric = 4) {
  return roundEdges(mesh, radius, segments)
}
/** Inset one triangular face of a closed solid by its key or zero-based index. */
export const inset = k.define('inset', (g: Geometry, face: number | string, distance: number) =>
  editFace(g, face, distance, 'inset'),
)
/** Lift one triangular face of a closed solid along its outward normal. */
export const extrude = k.define('extrude', (g: Geometry, face: number | string, distance: number) =>
  editFace(g, face, distance, 'extrude'),
)
/** Keep the original skin, offset an inner skin along angle-weighted normals and stitch boundary loops. */
export const solidify = k.define('solidify', solidifyMesh)

const split = k.define('subdivide', subdivideMesh)
/** Split triangles into four at their edge midpoints. Preserve UV seams and interpolate per-corner attributes. */
export function subdivide(mesh: Mesh, levels: Numeric = 1) {
  return split(mesh, levels)
}

const relax = k.define('smooth', smoothMesh)
/** Apply Laplacian smoothing to interior points using a strength in [0,1]. Boundary points stay fixed. */
export function smooth(mesh: Mesh, strength: Numeric = 0.5, iterations: Numeric = 1) {
  return relax(mesh, strength, iterations)
}
const join = k.define('weld', weldMesh)
/** Merge points within the tolerance into the first representative and discard collapsed triangles. */
export function weld(mesh: Mesh, tolerance: Numeric = 0) {
  return join(mesh, tolerance)
}

/** Offset each point by its corresponding vector, retaining its source key. */
export const deform = k.define('deform', deformMesh)
/** Move points along angle-weighted normals by one distance or one distance per point. */
export const displace = k.define('displace', (g: Geometry, distance: number | Vector) => {
  const normals = pointNormals(g)
  if (typeof distance !== 'number' && (!Array.isArray(distance) || distance.length !== normals.length))
    reject('modifier.offsets')
  return moved(
    g,
    g.positions.map((p, i) => {
      const d = typeof distance === 'number' ? distance : distance[i]
      if (!Number.isFinite(d)) reject('modifier.distance', i)
      return add(p, mul(normals[i], d))
    }),
  )
})

function alongY(g: Geometry, transform: (x: number, y: number, z: number, t: number) => Vector) {
  const { min, max } = bounds(g)
  const cx = (min[0] + max[0]) / 2,
    cz = (min[2] + max[2]) / 2
  const span = max[1] - min[1]
  positive(span)
  return moved(
    g,
    g.positions.map(([x, y, z]) => {
      const offset = y - min[1]
      const [u, v, w] = transform(x - cx, offset, z - cz, offset / span)
      return [u + cx, v + min[1], w + cz]
    }),
  )
}

/** Linearly scale cross-sections about the Y axis through the bounds centre, leaving the bottom fixed. */
export const taper = k.define('taper', (g: Geometry, endScale: number) => {
  positive(endScale)
  return alongY(g, (x, y, z, t) => {
    const scale = 1 + (endScale - 1) * t
    return [scale * x, y, scale * z]
  })
})

/** Rotate cross-sections progressively about the Y axis through the bounds centre. */
export const twist = k.define('twist', (g: Geometry, angle: number) => {
  if (!Number.isFinite(angle)) reject('modifier.angle')
  return alongY(g, (x, y, z, t) => {
    const a = angle * t,
      c = Math.cos(a),
      s = Math.sin(a)
    return [x * c + z * s, y, z * c - x * s]
  })
})

/** Curve the Y axis toward X, preserving arc length along the midline and rejecting a collapsed inner radius. */
export const bend = k.define('bend', (g: Geometry, angle: number) => {
  if (!Number.isFinite(angle) || Math.abs(angle) >= 2 * Math.PI) reject('modifier.angle')
  const { min, max } = bounds(g)
  if ((Math.abs(angle) * (max[0] - min[0])) / 2 >= max[1] - min[1]) reject('modifier.fold')
  return alongY(g, (x, y, z, t) => {
    const a = angle * t
    if (a === 0) return [x, y, z]
    // Half-angle form avoids cancellation at small angles.
    return [
      x * Math.cos(a) + y * ((2 * Math.sin(a / 2) ** 2) / a),
      y * (Math.sin(a) / a) - x * Math.sin(a),
      z,
    ]
  })
})
