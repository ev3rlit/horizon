import type { SourcePath } from '../result.js'
import { canonical } from '../interval.js'
import { localAt } from '../domains/segment.js'
import { sweepSphere } from '../domains/physics.js'
import { segmentIndex } from '../domains/spatial.js'

type Shape = { id: string; source: SourcePath }
export type XY = { x: number; z: number }
export type Collider = Shape &
  ({ kind: 'post'; center: XY; radius: number } | { kind: 'block' | 'enclosure'; min: XY; max: XY })
export type Normal = readonly [number, number]
type Candidate = {
  body: Collider
  fraction: number
  position: XY
  normal: Normal
}
const bias = 32 * Number.EPSILON
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const center = (p: XY): [number, number, number] => [p.x, 0, p.z]
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
function bounds(body: Collider) {
  if (body.kind === 'post') {
    const {
      center: { x, z },
      radius: r,
    } = body
    return { min: center({ x: x - r, z: z - r }), max: center({ x: x + r, z: z + r }), value: body }
  }
  return { min: center(body.min), max: center(body.max), value: body }
}

function intersects(body: Collider, p: XY, r: number) {
  // A large tangential coordinate must not widen the free space along
  // the normal. A flat face uses precisely the same bound as the sweep.
  if (body.kind === 'enclosure')
    return p.x < body.min.x + r || p.x > body.max.x - r || p.z < body.min.z + r || p.z > body.max.z - r
  let dx: number, dz: number
  if (body.kind === 'post') {
    dx = p.x - body.center.x
    dz = p.z - body.center.z
    r += body.radius
  } else {
    const { min, max } = body
    if (p.z >= min.z && p.z <= max.z) return p.x > min.x - r && p.x < max.x + r
    if (p.x >= min.x && p.x <= max.x) return p.z > min.z - r && p.z < max.z + r
    dx = p.x - clamp(p.x, min.x, max.x)
    dz = p.z - clamp(p.z, min.z, max.z)
  }
  const d = Math.hypot(dx, dz)
  if (!d) return true
  const margin = bias * (r + Math.abs(p.x) * (Math.abs(dx) / d) + Math.abs(p.z) * (Math.abs(dz) / d))
  return d < r - Math.max(margin, 4 * Number.MIN_VALUE)
}

/** Sweep a disc against the exact rounded offset of a rectangle. Flat
 * faces have a finite extent; each corner contributes only its outward
 * quadrant. An enclosure has four inward faces and sharp inside corners. */
function sweep(body: Collider, from: XY, to: XY, r: number, accept: (hit: Candidate) => void) {
  const dx = to.x - from.x,
    dz = to.z - from.z
  function circle(c: XY, radius: number, sx = 0, sz = 0) {
    const entry = sweepSphere(center(from), center(to), radius ? r : 0, center(c), radius || r)
    if (!entry) return
    const [nx, , nz] = entry.normal
    if (nx * sx < 0 || nz * sz < 0 || nx * dx + nz * dz >= -bias * Math.hypot(dx, dz)) return
    accept({
      body,
      fraction: entry.fraction,
      normal: [canonical(nx), canonical(nz)],
      position: { x: c.x + (r + radius) * nx, z: c.z + (r + radius) * nz },
    })
  }
  if (body.kind === 'post') return circle(body.center, body.radius)
  const { min, max } = body
  const inside = body.kind === 'enclosure'
  function face(axis: 'x' | 'z', edge: number, sign: number) {
    const speed = (axis === 'x' ? dx : dz) * -sign
    if (speed <= 0) return
    const at = edge + sign * r
    const gap = (from[axis] - at) * sign
    if ((to[axis] - at) * sign > 0 || gap < 0) return
    const fraction = canonical(Math.min(1, gap / speed))
    const other = axis === 'x' ? 'z' : 'x'
    // Correct the parametric rounding in local coordinates. A long
    // diagonal can otherwise step beyond one of two simultaneous faces.
    const residual = localAt(from[axis], to[axis], at, fraction)
    const along =
      localAt(from[other], to[other], 0, fraction) +
      ((residual * sign) / speed) * (axis === 'x' ? dz : dx)
    if (!inside && (along < min[other] || along > max[other])) return
    accept({
      body,
      fraction,
      position: axis === 'x' ? { x: at, z: along } : { x: along, z: at },
      normal: axis === 'x' ? [sign, 0] : [0, sign],
    })
  }
  const side = inside ? 1 : -1
  face('x', min.x, side)
  face('x', max.x, -side)
  face('z', min.z, side)
  face('z', max.z, -side)
  if (!inside) {
    circle(min, 0, -1, -1)
    circle({ x: min.x, z: max.z }, 0, -1, 1)
    circle({ x: max.x, z: min.z }, 0, 1, -1)
    circle(max, 0, 1, 1)
  }
}

export function collisionIndex(colliders: readonly Collider[], radius: number) {
  const enclosures = colliders.filter((b) => b.kind === 'enclosure')
  const solids = colliders.filter((b) => b.kind !== 'enclosure')
  const index = solids.length ? segmentIndex<Collider>(solids.map(bounds)) : undefined
  function blocking(p: XY) {
    let first: Collider | undefined
    function visit(body: Collider) {
      if ((!first || body.id < first.id) && intersects(body, p, radius)) first = body
    }
    for (const body of enclosures) visit(body)
    index?.(center(p), center(p), radius, visit)
    return first
  }
  function cast(from: XY, to: XY, supports?: ReadonlySet<string>) {
    if (from.x === to.x && from.z === to.z) return []
    let first = Infinity
    const hits: Candidate[] = []
    function visit(body: Collider, earliest = 0) {
      if (earliest > first + bias) return
      // A feasible projection stays outside each supporting half-plane.
      // The next leg cannot re-enter the same convex solid. An enclosure
      // still needs its other faces tested, even when sliding along one.
      if (body.kind !== 'enclosure' && supports?.has(body.id)) return
      sweep(body, from, to, radius, (hit) => {
        if (hit.fraction > first + bias) return
        if (hit.fraction < first - bias) hits.length = 0
        first = Math.min(first, hit.fraction)
        hits.push(hit)
      })
    }
    for (const body of enclosures) visit(body)
    index?.(center(from), center(to), radius, visit)
    if (hits.length < 2) return hits
    // Two far-away faces may have the same rounded fraction. Compare the
    // positions along the ray before breaking coincident ties by identity.
    const dx = to.x - from.x,
      dz = to.z - from.z,
      scale = Math.max(Math.abs(dx), Math.abs(dz))
    const earliest = hits.reduce((a, b) => {
      const advance =
        (b.position.x - a.position.x) * (dx / scale) + (b.position.z - a.position.z) * (dz / scale)
      return advance < 0 ? b : a
    })
    // Only the local contact scale determines a tie. A translated
    // scene must not merge parallel faces that are several ulps apart.
    const close = (a: number, b: number) =>
      Math.abs(a - b) <= Math.max(4 * Number.MIN_VALUE, bias * radius)
    const sorted = hits
      .filter(({ position: p, normal: n }) => {
        if (n[0] === 0 && earliest.normal[0] === 0 && p.z !== earliest.position.z) return false
        if (n[1] === 0 && earliest.normal[1] === 0 && p.x !== earliest.position.x) return false
        return close(p.x, earliest.position.x) && close(p.z, earliest.position.z)
      })
      .sort(
        (a, b) => order(a.body.id, b.body.id) || a.normal[0] - b.normal[0] || a.normal[1] - b.normal[1],
      )
    return sorted.filter(
      (h, i) =>
        !i ||
        h.body !== sorted[i - 1].body ||
        h.normal[0] !== sorted[i - 1].normal[0] ||
        h.normal[1] !== sorted[i - 1].normal[1],
    )
  }
  return { blocking, cast }
}

/** In two dimensions the nearest feasible displacement either lies on
 * one tangent or is zero at the apex. The most violated unit normal
 * supplies that tangent. A second incompatible boundary stops the disc. */
export function project(dx: number, dz: number, normals: readonly Normal[]) {
  let inward = 0,
    nx = 0,
    nz = 0
  for (const [x, z] of normals) {
    const weight = x * dx + z * dz
    if (weight < inward) {
      inward = weight
      nx = x
      nz = z
    }
  }
  const x = dx - nx * inward,
    z = dz - nz * inward
  const tolerance = bias * Math.hypot(dx, dz)
  if (Math.hypot(x, z) <= tolerance || normals.some(([a, b]) => a * x + b * z < -tolerance)) return
  return { x, z }
}
