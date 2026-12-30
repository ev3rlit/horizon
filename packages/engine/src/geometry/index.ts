/** Source vertices, corner attributes and surface correspondence. @module */
import {
  add,
  affine,
  cross,
  dot,
  mul,
  reject,
  sub,
  unit,
  vector,
  type Vector,
  type Vectors,
} from './affine.js'
export * from './affine.js'
export { fault as meshFault } from './tessellation/fault.js'
import { remesh, transferCorners } from './remesh.js'
export type { Remesh, TriangleRecipe } from './remesh.js'

export type Version = number | string
export type GeometryInput = Readonly<{
  key: string
  revision?: Version
  topology?: Version
  space?: string
  positions: Vectors
  pointKeys?: readonly string[]
  corners?: readonly number[]
  cornerKeys?: readonly string[]
  faceKeys?: readonly string[]
  normals?: Vectors
  tangents?: Vectors
  uv?: Vectors
}>
export type Geometry = GeometryInput &
  Readonly<{
    revision: Version
    topology: Version
    space: string
    stage: 'bind' | 'skeleton' | 'world'
    pointKeys: readonly string[]
    corners: readonly number[]
    cornerKeys: readonly string[]
    faceKeys: readonly string[]
    bounds: Bounds
    sample: number
    winding: readonly number[]
    corrections?: readonly string[]
  }>
export type Bounds = Readonly<{ min: Vector; max: Vector }>
export type Parents = Readonly<Record<string, readonly { key: string; factor: number }[]>>
export type Correspondence = Readonly<{
  from: Geometry
  to: Geometry
  parents: Parents
  cornerParents?: Parents
  faceParents?: Readonly<Record<string, string>>
  lost: readonly string[]
}>
export type Anchor = Readonly<{
  key: string
  topology: Version
  face: string
  bary: Vector
  offset: number
}>

/** Check that every source key is unique and nonempty. */
export function domain(keys: readonly string[]) {
  if (new Set(keys).size !== keys.length || keys.some((k) => typeof k !== 'string' || !k))
    reject('geometry.keys')
  return keys
}
function keys(input: readonly string[] | undefined, n: number) {
  if (input && input.length !== n) reject('geometry.count')
  return Object.freeze([...domain(input ?? Array.from({ length: n }, (_, i) => String(i)))])
}
function tuples(v: Vectors, n: number, len: number) {
  if (v.length !== len) reject('geometry.count')
  return Object.freeze(Array.from(v, (row) => Object.freeze(vector(row, n))))
}
/** Compute a local axis-aligned box over all source points, including unused points. */
export function bounds(geo: Pick<GeometryInput, 'positions'>): Bounds {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  if (!geo.positions.length) reject('geometry.empty')
  for (const p of geo.positions) {
    if (p.length !== 3 || !p.every(Number.isFinite)) reject('geometry.vector')
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i])
      max[i] = Math.max(max[i], p[i])
    }
  }
  return Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) })
}
/** Copy a versioned surface with per-point positions and per-corner attributes. Every three indices define a triangle. */
function create(src: GeometryInput): Geometry {
  const { key, revision = 1, topology = 1, space = 'bind' } = src
  if (
    !key ||
    !space ||
    [revision, topology].some((v) =>
      typeof v === 'number' ? !Number.isSafeInteger(v) || v < 0 : typeof v !== 'string' || !v,
    )
  )
    reject('geometry.identity')
  const positions = tuples(src.positions, 3, src.positions.length)
  const corners = Object.freeze(Array.from(src.corners ?? [])),
    n = corners.length
  if (n % 3 || corners.some((i) => !Number.isInteger(i) || i < 0 || i >= positions.length))
    reject('geometry.index')
  const pointKeys = keys(src.pointKeys, positions.length),
    cornerKeys = keys(src.cornerKeys, n),
    faceKeys = keys(src.faceKeys, n / 3)
  if (src.tangents && (!src.normals || src.tangents.some((t) => Math.abs(t[3]) !== 1)))
    reject('geometry.tangent')
  return Object.freeze({
    key,
    revision,
    topology,
    space,
    positions,
    pointKeys,
    corners,
    cornerKeys,
    faceKeys,
    ...(src.normals && { normals: tuples(src.normals, 3, n) }),
    ...(src.tangents && { tangents: tuples(src.tangents, 4, n) }),
    ...(src.uv && { uv: tuples(src.uv, 2, n) }),
    stage: 'bind',
    sample: 0,
    winding: Object.freeze(faceKeys.map(() => 1)),
    bounds: bounds({ positions }),
  })
}
/** Reject surfaces from different source revisions or with different element ordering. */
export function sameSource(a: Geometry, b: Geometry) {
  if (
    a.key !== b.key ||
    a.topology !== b.topology ||
    a.revision !== b.revision ||
    !([a.pointKeys, a.cornerKeys, a.faceKeys, a.corners] as const).every((list, i) => {
      const other = [b.pointKeys, b.cornerKeys, b.faceKeys, b.corners][i]
      return list.length === other.length && list.every((v, j) => v === other[j])
    })
  )
    reject('animation.geometry')
}
/** Publish a new surface sample while preserving the original element keys and recomputing bounds. */
export function sample(
  g: Geometry,
  positions: Vectors,
  attrs: {
    normals?: Vectors
    tangents?: Vectors
    stage?: Geometry['stage']
    space?: string
    winding?: readonly number[]
  } = {},
): Geometry {
  const p = tuples(positions, 3, g.positions.length)
  const n = g.corners.length
  return Object.freeze({
    ...g,
    positions: p,
    sample: g.sample + 1,
    bounds: bounds({ positions: p }),
    stage: attrs.stage ?? g.stage,
    space: attrs.space ?? g.space,
    ...(attrs.winding && { winding: Object.freeze([...attrs.winding]) }),
    ...(attrs.normals && { normals: tuples(attrs.normals, 3, n) }),
    ...(attrs.tangents && { tangents: tuples(attrs.tangents, 4, n) }),
  })
}
/** Apply one column-major affine matrix per point. Reject conflicting winding signs within a triangle. */
export function transformSurface(g: Geometry, matrices: Vectors, stage = g.stage, space = g.space) {
  if (matrices.length !== g.positions.length) reject('animation.count')
  const local = matrices.map(affine)
  const normals = g.normals?.map((n, i) => local[g.corners[i]].normal(n))
  const tangents = g.tangents?.map((t, i) => local[g.corners[i]].tangent(t, normals![i]))
  const winding = g.winding.map((w, f) => {
    const signs = g.corners.slice(f * 3, f * 3 + 3).map((i) => local[i].sign)
    if (signs.some((s) => s !== signs[0])) reject('animation.direction', f)
    return w * signs[0]
  })
  return sample(
    g,
    g.positions.map((p, i) => local[i].point(p)),
    { normals, tangents, winding, stage, space },
  )
}
/** Resolve a face index into its positions, edges and source keys. */
function triangle(g: Geometry, f: number) {
  if (f < 0 || !Number.isInteger(f) || f >= g.faceKeys.length) reject('geometry.face')
  const indices = g.corners.slice(f * 3, f * 3 + 3)
  const [a, b, c] = indices.map((i) => g.positions[i])
  return {
    a,
    b,
    c,
    u: sub(b, a),
    v: sub(c, a),
    pointKeys: indices.map((i) => g.pointKeys[i]),
    face: g.faceKeys[f],
    cornerKeys: g.cornerKeys.slice(f * 3, f * 3 + 3),
  }
}
/** Rebuild flat directions per corner, never across two UV islands. */
export function directions(g: Geometry): Geometry {
  const normals: number[][] = [],
    tangents: number[][] = []
  for (let f = 0; f < g.faceKeys.length; f++) {
    const { u, v } = triangle(g, f)
    const n = mul(unit(cross(u, v)), g.winding[f])
    normals.push(n, n, n)
    if (g.tangents) {
      if (!g.uv) reject('geometry.uv')
      const [a, b, c] = g.uv.slice(f * 3, f * 3 + 3),
        x = sub(b, a),
        y = sub(c, a),
        det = x[0] * y[1] - x[1] * y[0]
      if (Math.abs(det) <= 1e-12) reject('animation.direction', f)
      const t = [...unit(mul(sub(mul(u, y[1]), mul(v, x[1])), 1 / det)), Math.sign(det) * g.winding[f]]
      tangents.push(t, t, t)
    }
  }
  return Object.freeze({
    ...g,
    normals: tuples(normals, 3, g.corners.length),
    ...(g.tangents && { tangents: tuples(tangents, 4, g.corners.length) }),
  })
}
/** Replace positions and reconstruct existing corner directions from the resulting triangles. */
export function resurface(g: Geometry, positions: Vectors) {
  const out = sample(g, positions)
  return g.normals ? directions(out) : out
}
/** Attach a point to a source face using barycentric weights and a signed normal offset. */
function anchor(face: string | number, bary: Vector, offset: number, g: Geometry): Anchor {
  const tri = triangle(g, typeof face === 'number' ? face : g.faceKeys.indexOf(face))
  vector(bary)
  if (
    !Number.isFinite(offset) ||
    bary.some((w) => w < 0) ||
    Math.abs(bary.reduce((s, w) => s + w, 0) - 1) > 1e-9
  )
    reject('geometry.bary')
  return { key: g.key, topology: g.topology, face: tri.face, bary: [...bary], offset }
}
/** Resolve an anchor on the current surface. A changed topology or collapsed face invalidates it. */
function follow(ref: Anchor, g: Geometry) {
  if (ref.key !== g.key || ref.topology !== g.topology) reject('geometry.topology')
  const f = g.faceKeys.indexOf(ref.face),
    { a, b, c, u, v, pointKeys, face, cornerKeys } = triangle(g, f)
  const normal = mul(unit(cross(u, v)), g.winding[f])
  const position = [a, b, c].reduce<number[]>(
    (s, p, i) => add(s, mul(p, ref.bary[i])),
    mul(normal, ref.offset),
  )
  return { position, normal, pointKeys, face, cornerKeys }
}
/** Find the closest triangle along the positive ray and retain its source anchor. */
function raycast(origin: Vector, direction: Vector, g: Geometry) {
  const d = unit(vector(direction))
  vector(origin)
  let best: ({ distance: number; anchor: Anchor } & ReturnType<typeof follow>) | undefined
  for (let i = 0; i < g.faceKeys.length; i++) {
    const { a, u, v } = triangle(g, i),
      h = cross(d, v),
      det = dot(u, h)
    if (Math.abs(det) < 1e-12) continue
    const s = sub(origin, a),
      q = cross(s, u),
      x = dot(s, h) / det,
      y = dot(d, q) / det,
      t = dot(v, q) / det
    if (x < 0 || y < 0 || x + y > 1 || t < 0 || (best && best.distance <= t)) continue
    // Use the same sum as the edge test. (1 - x) - y can round below zero on the edge.
    const ref = anchor(i, [1 - (x + y), x, y], 0, g)
    best = { distance: t, anchor: ref, ...follow(ref, g) }
  }
  return best
}
/** Match new points to weighted parents. A new key requires explicit parents whose factors sum to one. */
function correspond(from: Geometry, to: Geometry, parents: Parents): Correspondence {
  const prior = new Set(from.pointKeys),
    used = new Set<string>(),
    wanted = new Set(to.pointKeys)
  if (Object.keys(parents).some((k) => !wanted.has(k))) reject('geometry.extra')
  const entries = to.pointKeys.map((key) => {
    const row = Object.hasOwn(parents, key) ? parents[key] : prior.has(key) ? [{ key, factor: 1 }] : []
    domain(row.map((r) => r.key))
    let sum = 0
    for (const p of row) {
      if (!prior.has(p.key) || !Number.isFinite(p.factor) || p.factor < 0)
        reject('geometry.parent', key, p.key)
      sum += p.factor
      if (p.factor) used.add(p.key)
    }
    if (Math.abs(sum - 1) > 1e-9) reject('geometry.parentSum', key)
    return [key, Object.freeze(row.map((p) => Object.freeze({ ...p })))] as const
  })
  return Object.freeze({
    from,
    to,
    parents: Object.freeze(Object.fromEntries(entries)),
    lost: Object.freeze([...prior].filter((k) => !used.has(k))),
  })
}
/** Interpolate source attributes through a correspondence or select a named parent for a protected value. */
function transfer(
  values: Readonly<Record<string, Vector>>,
  map: Correspondence,
  choose: Readonly<Record<string, string>> = {},
): Record<string, Vector> {
  return Object.fromEntries(
    map.to.pointKeys.map((k) => {
      const group = map.parents[k]
      const selected = Object.hasOwn(choose, k) ? choose[k] : undefined
      if (selected !== undefined && !group.some((p) => p.key === selected))
        reject('geometry.selection', k)
      let result: number[] | undefined
      for (const { key, factor } of group) {
        if (!Object.hasOwn(values, key)) reject('geometry.missing', key)
        const v = values[key]
        result = add(
          result ?? v.map(() => 0),
          mul(
            vector(v, result?.length ?? v.length),
            selected === undefined ? factor : Number(key === selected),
          ),
        )
      }
      return [k, result!]
    }),
  )
}
/** Create and sample source surfaces without losing point and corner identity. */
export const geometry = {
  remesh,
  transferCorners,
  create,
  bounds,
  anchor,
  follow,
  raycast,
  correspond,
  transfer,
  directions,
  triangle,
  sameSource,
  transform: transformSurface,
}

export { cellVolume, type Cell } from './cells.js'

export { applyDelta, applyCorrections, type SurfaceDelta, type Correction } from './corrective.js'
