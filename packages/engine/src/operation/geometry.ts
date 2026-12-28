/** Composable indexed primitives and modeling operations, in the caller's length unit. @module */
import { kernel, type Argument } from './kernel.js'
import {
  cross,
  dot,
  sub,
  unit,
  affine,
  reject,
  vector,
  type Geometry,
  type Vector,
  type Vectors,
} from '../geometry/index.js'
import { boxMesh, cylinderMesh, planeMesh, sphereMesh } from '../geometry/tessellation/meshes.js'
import {
  extrudeMesh,
  insetOutline,
  latheMesh,
  roundOutline as roundCorners,
  sheetMesh,
  tubeMesh,
  type Point2,
} from '../geometry/tessellation/shapes.js'
import type { Vec3 } from '../geometry/tessellation/types.js'
import { indexed, merged, transformed, type Shape } from './geometry-mesh.js'
import { transform as spatial } from '../spatial/index.js'
export { materialize } from './geometry-artifact.js'

const k = kernel('geometry')
export const geometryPorts = k.ports
type N = Argument<number>
type Profile = Argument<Vectors>
function points(rows: Vectors, least: number): Point2[] {
  count(rows.length, least)
  return rows.map((p) => vector(p, 2) as [number, number])
}
function xyz(v: Vector): Vec3 {
  return vector(v) as [number, number, number]
}
function positive(n: number) {
  if (!Number.isFinite(n) || n <= 0) reject('geometry.positive')
  return n
}
function count(n: number, min = 3) {
  if (!Number.isSafeInteger(n) || n < min || n > 4096) reject('geometry.resolution')
  return n
}
function grid(a: number, b: number) {
  if (a * b > 262144) reject('geometry.resolution')
}
const cuboid = k.define('box', (size: Vector | number) =>
  indexed(boxMesh('box', typeof size === 'number' ? size : xyz(size))),
)
/** Origin-centred box with a scalar side or XYZ dimensions. */
export function box(size: Argument<Vector | number> = 1) {
  return cuboid(size)
}
const flat = k.define('plane', (width: number, depth: number, segments: number) => {
  grid(count(segments, 1), segments)
  return indexed(planeMesh('plane', { width, depth, segments }))
})
/** Horizontal XZ grid facing +Y. */
export function plane(width: N = 1, depth: N = 1, segments: N = 1) {
  return flat(width, depth, segments)
}
const globe = k.define('sphere', (radius: number, segments: number) => {
  grid(count(segments, 4), segments / 2)
  return indexed(sphereMesh('sphere', { radius, segments }))
})
/** Latitude-longitude sphere with an even number of longitudinal segments. */
export function sphere(radius: N = 0.5, segments: N = 32) {
  return globe(radius, segments)
}
const drum = k.define('cylinder', (radius: number, height: number, segments: number) =>
  indexed(cylinderMesh('cylinder', { radius, height, segments: count(segments) })),
)
/** Capped cylinder aligned with Y. */
export function cylinder(radius: N = 0.5, height: N = 1, segments: N = 32) {
  return drum(radius, height, segments)
}

function lathe(key: string, p: Vectors, n: number, closed: boolean, crease: number) {
  grid(count(p.length, closed ? 3 : 2), count(n))
  if (typeof closed !== 'boolean' || !Number.isFinite(crease) || crease < 0) reject('geometry.profile')
  return indexed(latheMesh(key, { points: points(p, 2), segments: n, closed, crease }))
}
const turned = k.define('revolve', (p: Vectors, n: number, closed: boolean, crease: number) =>
  lathe('revolve', p, n, closed, crease),
)
/** Revolve [radius,Y] pairs about Y. Closed joins the final profile edge to the first. */
export function revolve(
  profile: Profile,
  segments: N = 32,
  closed: Argument<boolean> = false,
  crease: N = 0.6,
) {
  return turned(profile, segments, closed, crease)
}
const pointed = k.define('cone', (radius: number, height: number, n: number) => {
  const h = positive(height) / 2
  return lathe(
    'cone',
    [
      [0, -h],
      [positive(radius), -h],
      [0, h],
    ],
    n,
    false,
    0,
  )
})
/** A capped cone with its apex on +Y. */
export function cone(radius: N = 0.5, height: N = 1, segments: N = 32) {
  return pointed(radius, height, segments)
}
const ring = k.define('torus', (major: number, minor: number, n: number, m: number) => {
  if (positive(major) <= positive(minor)) reject('geometry.radius')
  const profile = Array.from({ length: count(m) }, (_, i) => {
    const a = (2 * Math.PI * i) / m
    return [major + minor * Math.cos(a), minor * Math.sin(a)]
  })
  return lathe('torus', profile, n, true, Math.PI)
})
/** Ring about Y with a minor radius strictly below its major radius. */
export function torus(major: N, minor: N, segments: N = 48, sides: N = 16) {
  return ring(major, minor, segments, sides)
}
const pill = k.define('capsule', (radius: number, height: number, n: number) => {
  const r = positive(radius),
    half = positive(height) / 2
  const m = Math.ceil(count(n) / 4)
  const profile = [-1, 1].flatMap((s) =>
    Array.from({ length: m + 1 }, (_, i) => {
      const u = s < 0 ? m - i : i
      const a = (Math.PI * u) / (2 * m)
      return [u === m ? 0 : r * Math.cos(a), s * (half + r * Math.sin(a))]
    }),
  )
  const body = lathe('capsule', profile, n, false, Math.PI)
  const normals = body.corners.map((i) => {
    const [x, y, z] = body.positions[i]
    return unit([x, y - Math.sign(y) * half, z])
  })
  return { ...body, normals }
})
/** Y-aligned capsule. Height measures the straight span between the two hemispheres. */
export function capsule(radius: N, height: N, segments: N = 32) {
  return pill(radius, height, segments)
}

const rounded = k.define('roundOutline', (p: Vectors, r: number, steps: number) => {
  grid(p.length, count(steps, 1))
  return roundCorners(points(p, 3), r, steps)
})
/** Round a closed XY outline, limiting corners to the adjacent edge lengths. */
export function roundOutline(profile: Profile, radius: N, steps: N = 3) {
  return rounded(profile, radius, steps)
}
// The ear clipper can succeed on a crossing outline with positive net area.
// Reject all contacts between nonadjacent edges, including collinear overlap.
function loop(p: readonly Point2[]) {
  const side = (a: Point2, b: Point2, c: Point2) =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
  let area = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i],
      b = p[(i + 1) % p.length]
    if (a[0] === b[0] && a[1] === b[1]) reject('geometry.edge', i)
    area += a[0] * b[1] - a[1] * b[0]
    for (let j = i + 2; j < p.length; j++) {
      if (!i && j === p.length - 1) continue
      const c = p[j],
        d = p[(j + 1) % p.length]
      if (
        Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
        Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
        Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
        Math.max(c[1], d[1]) < Math.min(a[1], b[1])
      )
        continue
      if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0)
        reject('geometry.crossing', i, j)
    }
  }
  if (!(area > 0)) reject('geometry.orientation')
  return p
}
const prism = k.define('extrude', (p: Vectors, depth: number, bevel: number, crease: number) => {
  const pts = loop(points(p, 3))
  if (bevel > 0) loop(insetOutline(pts, bevel))
  if (!Number.isFinite(crease) || crease < 0) reject('geometry.crease')
  return indexed(extrudeMesh('extrude', { points: pts, length: depth, bevel, crease }))
})
/** Extrude a simple counterclockwise XY loop along Z, centred at Z=0. */
export function extrude(profile: Profile, depth: N, bevel: N = 0, crease: N = 0.6) {
  return prism(profile, depth, bevel, crease)
}
const pipe = k.define('tube', (p: Vectors, r: number, n: number) => {
  grid(count(p.length, 2), count(n))
  const path = p.map(xyz)
  if (path.some((a, i) => i > 0 && a.every((x, k) => x === path[i - 1][k]))) reject('geometry.path')
  for (let j = 1; j < path.length - 1; j++) {
    const a = unit(sub(path[j], path[j - 1])),
      b = unit(sub(path[j + 1], path[j]))
    if (dot(a, b) < 0 && Math.hypot(...cross(a, b)) < 1e-12) reject('geometry.path', j)
  }
  return indexed(tubeMesh('tube', { points: path, radius: positive(r), segments: n }))
})
/** Capped tube along a spatial polyline. */
export function tube(path: Profile, radius: N, segments: N = 12) {
  return pipe(path, radius, segments)
}
/** Rectangular array of XYZ samples, row first. Faces use column direction cross row direction. */
export const sheet = k.define('sheet', (net: readonly Vectors[]) => {
  const rows = count(net.length, 2) - 1,
    columns = count(net[0].length, 2) - 1
  grid(net.length, net[0].length)
  if (net.some((row) => row.length !== columns + 1)) reject('geometry.grid')
  const samples = net.map((row) => row.map(xyz))
  return indexed(
    sheetMesh('sheet', {
      columns: rows,
      rows: columns,
      uv: (v, u) => [u, v],
      at: (v, u) =>
        samples[Math.min(rows, Math.max(0, Math.round(v * rows)))][
          Math.min(columns, Math.max(0, Math.round(u * columns)))
        ],
    }),
  )
})

function arcPoints(radius: number, start: number, end: number, segments: number, closed: boolean) {
  positive(radius)
  count(segments, closed ? 3 : 1)
  if (!Number.isFinite(end - start) || start === end) reject('geometry.arc')
  return Array.from({ length: segments + Number(!closed) }, (_, i): Point2 => {
    const angle = start + ((end - start) * i) / segments
    return [radius * Math.cos(angle), radius * Math.sin(angle)]
  })
}
const circular = k.define('circle', (r: number, n: number) => arcPoints(r, 0, Math.PI * 2, n, true))
/** A closed counterclockwise XY profile with no repeated final point. */
export function circle(radius: N, segments: N = 32) {
  return circular(radius, segments)
}
const circularArc = k.define('arc', (r: number, a: number, b: number, n: number) =>
  arcPoints(r, a, b, n, false),
)
/** A sampled XY arc with both endpoints and angles in radians. */
export function arc(radius: N, start: N, end: N, segments: N = 16) {
  return circularArc(radius, start, end, segments)
}
/** Validate and copy a simple counterclockwise XY profile. */
export const polygon = k.define('polygon', (p: Vectors) => loop(points(p, 3)))
/** Validate and copy XYZ samples for a path. */
export const polyline = k.define('polyline', (p: Vectors) => {
  count(p.length, 2)
  return p.map(xyz)
})

/** Combine same-material geometries, retaining source corners, in collection order. */
export const merge = k.define('merge', merged)
/** Bake an affine map including inverse-transpose normals and winding. */
export const transform = k.define('transform', transformed)
/** Label a finished shape with a renderer material key. */
export const material = k.define('material', (g: Geometry, name: string): Shape => {
  if (typeof name !== 'string' || !name.trim()) reject('geometry.material')
  return { ...g, material: name }
})
export type Placement = Readonly<{ shape: Shape; matrix: Vector }>
function place(shape: Shape, matrix: Vector): Placement {
  affine(matrix)
  return { shape, matrix }
}
const placed = k.define('instance', place)
/** Place a prototype without rewriting its vertices. */
export function instance(shape: Argument<Shape>, matrix: Argument<Vector> = spatial.identity()) {
  return placed(shape, matrix)
}
/** Reuse one evaluated prototype over an entire collection of affine maps. */
export const instances = k.define('instances', (shape: Shape, matrices: Vectors) =>
  matrices.map((m) => place(shape, m)),
)
export {
  bounds,
  center,
  area,
  volume,
  centroid,
  distance,
  closestPoint,
  intersect,
  contains,
  raycast,
  samplePosition,
  sampleNormal,
  validate,
  checkManifold,
  checkSelfIntersection,
} from './analysis.js'
