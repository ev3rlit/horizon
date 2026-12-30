import {
  geometry,
  sub,
  add,
  dot,
  mul,
  cross,
  unit,
  sample,
  type Geometry,
  type Vectors,
  type Vector,
} from 'everlight-engine/geometry'
import { fail, type Invocation, type linkField } from './field.js'
import { prepare, type SiteMap } from './sites.js'

type FieldPlan = ReturnType<typeof linkField>
export function validFaces(g: Geometry, base?: Geometry) {
  for (let i = 0; i < g.faceKeys.length; i++) {
    const { u, v } = geometry.triangle(g, i)
    const n = cross(u, v)
    if (!Number.isFinite(dot(n, n)) || Math.hypot(...n) <= 1e-12)
      fail('animation.direction', ['faceKeys', i])
    if (base) {
      const original = geometry.triangle(base, i)
      if (dot(cross(original.u, original.v), n) <= 0) fail('morph.fold', ['faceKeys', i])
    } else if (
      g.normals &&
      g.normals.slice(i * 3, i * 3 + 3).reduce((s, d) => s + dot(n, d), 0) * g.winding[i] <= 0
    )
      fail('morph.fold', ['faceKeys', i])
  }
  return g
}
function finish(g: Geometry, positions: Vectors, groups?: string[]) {
  const next = validFaces(sample(g, positions), g)
  if (!g.normals) return next
  const flat = geometry.directions(next)
  if (!groups) return flat
  if (groups.length !== g.corners.length) fail('morph.correspondence', ['directions', 'groups'])
  const sums = new Map<string, Vector>()
  const keys = g.corners.map((p, i) => JSON.stringify([p, groups[i], g.uv?.[i]]))
  keys.forEach((k, i) => sums.set(k, add(sums.get(k) ?? [0, 0, 0], flat.normals![i])))
  const normals = keys.map((k) => unit(sums.get(k)!))
  const tangents = flat.tangents?.map((row, i) => {
    const t = row.slice(0, 3),
      n = normals[i]
    return [...unit(sub(t, mul(n, dot(t, n)))), row[3]]
  })
  return validFaces(sample(g, positions, { normals, tangents }))
}
export function applyField(
  g: Geometry,
  sites: SiteMap,
  params: Record<string, unknown>,
  policy: Invocation['directions'],
  field: FieldPlan,
  columns?: FieldPlan,
) {
  const rows = prepare(g, sites)
  const moved = (positions: Vectors) => {
    const points = rows(positions)
    const offsets = field.run(points, params) as Vectors
    return positions.map((p, i) =>
      sites.rows[i].selected ? add(p, mul(offsets[i], sites.rows[i].weight)) : p,
    )
  }
  const positions = moved(g.positions)
  if (policy.kind === 'surface') return finish(g, positions, policy.groups)
  let jacobians: readonly Vectors[]
  if (policy.kind === 'difference') {
    const h = policy.step
    const shifts = [0, 1, 2].map((k) =>
      moved(g.positions.map((p) => p.map((x, j) => (j === k ? x + h : x)))),
    )
    jacobians = positions.map((p, i) => shifts.map((shift) => mul(sub(shift[i], p), 1 / h)))
  } else jacobians = columns!.run(rows(g.positions), params) as readonly Vectors[]
  const matrices = jacobians.map((matrix, i) => {
    // Numeric differences already include the mask. Explicit columns describe the unmasked mapping.
    const weight = policy.kind === 'columns' ? sites.rows[i].weight : 1
    const [x, y, z] =
      weight === 1
        ? matrix
        : matrix.map((v, j) => v.map((a, k) => a * weight + (k === j ? 1 - weight : 0)))
    return [...x, 0, ...y, 0, ...z, 0, 0, 0, 0, 1]
  })
  const oriented = geometry.transform(g, matrices)
  return validFaces(
    sample(g, positions, {
      normals: oriented.normals,
      tangents: oriented.tangents,
      winding: oriented.winding,
    }),
  )
}
