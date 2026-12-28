/** Closed triangle surfaces and pointwise distance queries. @module */
import { Triangle, Vector3 } from '../spatial/math.js'
import type { Geometry } from '../geometry/index.js'
import type { Vec3 } from '../spatial/index.js'
export type TriangleSurface = Pick<Geometry, 'positions' | 'corners' | 'space'>
export type InsideSign = 'negativeInside' | 'positiveInside'
export type DistanceSurface = Readonly<
  TriangleSurface & { kind: 'signedDistance'; sign: InsideSign; unit: 'm' }
>
function point(p: readonly number[]) {
  if (p.length !== 3 || !p.every(Number.isFinite)) throw RangeError('field.vector')
  return new Vector3(p[0], p[1], p[2])
}
/** Prepare a consistently wound closed surface. Each oriented edge must have exactly one reverse edge. */
export function prepareSurface(source: TriangleSurface, sign: InsideSign): DistanceSurface {
  const { positions, corners, space } = source
  if (
    !space ||
    !['negativeInside', 'positiveInside'].includes(sign) ||
    corners.length < 12 ||
    corners.length % 3
  )
    throw RangeError('field.surface')
  const points = positions.map(point)
  const links = new Map<number, Map<number, number>>()
  const faces = new Set<string>()
  for (let i = 0; i < corners.length; i += 3) {
    const ids = corners.slice(i, i + 3)
    if (ids.some((j) => !Number.isSafeInteger(j) || j < 0 || j >= points.length))
      throw RangeError('field.index')
    const [a, b, c] = ids.map((j) => points[j])
    const area = new Triangle(a, b, c).getArea()
    const key = [...ids].sort((x, y) => x - y).join(',')
    if (!(area > 0 && Number.isFinite(area)) || faces.has(key)) throw RangeError('field.degenerate')
    faces.add(key)
    for (let j = 0; j < 3; j++) {
      const from = ids[j],
        to = ids[(j + 1) % 3]
      const ring = links.get(from) ?? new Map<number, number>()
      if (ring.has(to)) throw RangeError('field.winding')
      ring.set(to, ids[(j + 2) % 3])
      links.set(from, ring)
    }
  }
  // A single cycle around each vertex rejects boundary edges and shells touching only at a vertex.
  for (const [from, ring] of links) {
    const first = ring.keys().next().value!
    let id = first
    const seen = new Set<number>()
    while (!seen.has(id)) {
      if (!links.get(id)?.has(from) || !ring.has(id)) throw RangeError('field.open')
      seen.add(id)
      id = ring.get(id)!
    }
    if (id !== first || seen.size !== ring.size) throw RangeError('field.nonManifold')
  }
  // Require nonzero enclosed volume independently for disconnected components.
  const component = new Map<number, number>(),
    volumes = new Map<number, number>()
  for (const seed of links.keys()) {
    if (component.has(seed)) continue
    const stack = [seed]
    while (stack.length) {
      const id = stack.pop()!
      if (component.has(id)) continue
      component.set(id, seed)
      for (const j of links.get(id)!.keys()) if (!component.has(j)) stack.push(j)
    }
  }
  for (let i = 0; i < corners.length; i += 3) {
    const seed = component.get(corners[i])!,
      origin = points[seed]
    const [a, b, c] = [0, 1, 2].map((j) => points[corners[i + j]].clone().sub(origin))
    volumes.set(seed, (volumes.get(seed) ?? 0) + a.dot(b.cross(c)))
  }
  for (const volume of volumes.values())
    if (!Number.isFinite(volume) || volume === 0) throw RangeError('field.volume')
  return Object.freeze({
    kind: 'signedDistance',
    space,
    unit: 'm',
    sign,
    positions: Object.freeze(points.map((p) => Object.freeze(p.toArray()))),
    corners: Object.freeze([...corners]),
  })
}
/** Measure closest triangle distance. A nonzero solid-angle winding classifies interior points, including reversed shells. */
export function surfaceDistance(f: TriangleSurface, p: Vec3, sign?: InsideSign) {
  const q = point(p),
    nearest = new Vector3(),
    triangle = new Triangle(),
    cross = new Vector3()
  let d = Infinity,
    omega = 0
  for (let i = 0; i < f.corners.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => point(f.positions[f.corners[i + j]]))
    const r = triangle.set(a, b, c).closestPointToPoint(q, nearest).distanceTo(q)
    if (r === 0) return 0
    d = Math.min(d, r)
    if (!sign) continue
    a.sub(q).normalize()
    b.sub(q).normalize()
    c.sub(q).normalize()
    omega += 2 * Math.atan2(a.dot(cross.crossVectors(b, c)), 1 + a.dot(b) + b.dot(c) + c.dot(a))
  }
  if (!Number.isFinite(d) || !Number.isFinite(omega)) throw RangeError('field.distance')
  const inside = Math.abs(omega) > 2 * Math.PI
  return sign && inside === (sign === 'negativeInside') ? -d : d
}
