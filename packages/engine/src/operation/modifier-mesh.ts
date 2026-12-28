import {
  add,
  cross,
  directions,
  dot,
  geometry,
  mul,
  reject,
  sample,
  sub,
  unit,
  vector,
  type Geometry,
  type GeometryInput,
  type Vector,
  type Vectors,
} from '../geometry/index.js'
import { validateSolid } from '../modeling/quality.js'
import { triangles } from './analysis-solid.js'
import type { Shape } from './geometry-mesh.js'

export function count(value: number, max: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) reject('modifier.count')
}

export function positive(value: number) {
  if (!(Number.isFinite(value) && value > 0)) reject('modifier.distance')
}

// The geometry kernel owns topology and corner attributes. A material key
// belongs to the whole shape, so carry it across fresh geometry allocations.
function withMaterial(source: Shape, result: Geometry): Shape {
  return source.material === undefined ? result : Object.freeze({ ...result, material: source.material })
}

// A topology edit starts a fresh source and bakes any inherited reflection into
// corner order. Corner data must travel with those corners, not with points.
export function bind(g: Geometry) {
  if (g.stage !== 'bind' || !g.corners.length || g.winding.length !== g.faceKeys.length)
    reject('modifier.source')
  const ids = g.corners.map((_, i) => {
    const w = g.winding[Math.floor(i / 3)]
    if (w !== 1 && w !== -1) reject('modifier.winding')
    return w === 1 || i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1
  })
  return withMaterial(
    g,
    geometry.create({
      ...g,
      corners: ids.map((i) => g.corners[i]),
      cornerKeys: ids.map((i) => g.cornerKeys[i]),
      normals: g.normals && ids.map((i) => g.normals![i]),
      uv: g.uv && ids.map((i) => g.uv![i]),
      tangents: g.tangents && ids.map((i) => g.tangents![i]),
    }),
  )
}

export function next(g: Geometry, op: string, data: Omit<GeometryInput, 'key'>) {
  return withMaterial(
    g,
    geometry.create({
      ...data,
      key: g.key,
      space: g.space,
      revision: g.revision + ':' + op,
      topology: g.topology + ':' + op,
    }),
  )
}

function edge(a: number, b: number) {
  return a < b ? a + '/' + b : b + '/' + a
}
function edges(g: Geometry) {
  const found = new Map<string, { a: number; b: number; boundary: boolean }>()
  for (let i = 0; i < g.corners.length; i++) {
    const a = g.corners[i],
      b = g.corners[i % 3 === 2 ? i - 2 : i + 1]
    const name = edge(a, b),
      e = found.get(name)
    if (a === b || (e && (!e.boundary || e.a === a))) reject('modifier.incidence', i)
    if (e) e.boundary = false
    else found.set(name, { a, b, boundary: true })
  }
  return found.values()
}

// A face diagonal should not change a box corner's normal. Weight each face by
// the actual angle at this vertex rather than by its area or triangle count.
export function pointNormals(g: Geometry) {
  const sums = g.positions.map(() => [0, 0, 0])
  for (let f = 0; f < g.faceKeys.length; f++) {
    const indices = g.corners.slice(3 * f, 3 * f + 3)
    for (const [i, v] of indices.entries()) {
      const a = sub(g.positions[indices[(i + 1) % 3]], g.positions[v])
      const b = sub(g.positions[indices[(i + 2) % 3]], g.positions[v])
      const n = cross(a, b),
        theta = Math.atan2(Math.hypot(...n), dot(a, b))
      sums[v] = add(sums[v], mul(unit(n), theta * g.winding[f]))
    }
  }
  return sums.map(unit)
}

export function moved(g: Geometry, points: Vectors): Shape {
  if (!g.corners.length) reject('modifier.source')
  // A pure translation changes no surface direction or smooth shading seam.
  const delta = sub(points[0], g.positions[0])
  if (points.every((p, i) => p.every((x, j) => x === g.positions[i][j] + delta[j])))
    return sample(g, points)
  return directions(sample(g, points))
}

export function smoothMesh(g: Geometry, strength: number, iterations: number) {
  count(iterations, 128)
  if (!(Number.isFinite(strength) && strength >= 0 && strength <= 1)) reject('modifier.strength')
  const adj = g.positions.map(() => [] as number[]),
    fixed = new Set<number>()
  for (const { a, b, boundary } of edges(g)) {
    adj[a].push(b)
    adj[b].push(a)
    if (boundary) {
      fixed.add(a)
      fixed.add(b)
    }
  }
  let points = g.positions
  for (let round = 0; round < iterations; round++) {
    points = points.map((p, i) => {
      const group = adj[i]
      if (fixed.has(i) || !group.length) return p
      const delta = group.reduce((sum, j) => add(sum, sub(points[j], p)), [0, 0, 0])
      return add(p, mul(delta, strength / group.length))
    })
  }
  return moved(g, points)
}

export function subdivideMesh(source: Geometry, levels: number) {
  count(levels, 8)
  if (source.corners.length * 4 ** levels > 3_000_000) reject('modifier.limit')
  let g = bind(source)
  for (let level = 0; level < levels; level++) {
    // Use the existing correspondence kernel so adjacent faces share their
    // midpoint, but every UV/normal interpolation stays in the source face.
    const parents: Record<string, { key: string; factor: number }[]> = Object.create(null)
    for (const key of g.pointKeys) parents[key] = [{ key, factor: 1 }]
    const cache = new Map<string, string>()
    function midpoint(i: number, j: number) {
      const key = edge(i, j)
      const found = cache.get(key)
      if (found) return found
      let mid = 'mid/' + key
      while (Object.hasOwn(parents, mid)) mid += '*'
      parents[mid] = [i, j].map((v) => ({ key: g.pointKeys[v], factor: 0.5 }))
      cache.set(key, mid)
      return mid
    }
    const faces = g.faceKeys.flatMap((source, f) => {
      const [i, j, k] = g.corners.slice(f * 3, f * 3 + 3)
      const a = midpoint(i, j),
        b = midpoint(j, k),
        c = midpoint(k, i)
      const rows: [string, string, string][] = [
        [g.pointKeys[i], a, c],
        [a, g.pointKeys[j], b],
        [c, b, g.pointKeys[k]],
        [a, b, c],
      ]
      return rows.map((points, n) => ({ key: source + '/' + n, source, points }))
    })
    g = geometry.remesh(g, {
      parents,
      faces,
      revision: g.revision + ':split',
      topology: g.topology + ':split',
    }).geometry
  }
  return withMaterial(source, g)
}

export function solidifyMesh(source: Geometry, thickness: number): Shape {
  positive(thickness)
  const g = bind(source)
  const n = g.positions.length
  const normals = pointNormals(g)
  const inside = g.positions.map((p, i) => sub(p, mul(normals[i], thickness)))
  const corners = [...g.corners],
    uv: Vector[] | undefined = g.uv && [...g.uv]
  const faceKeys = g.faceKeys.map((k) => 'front/' + k)
  for (let f = 0; f < g.faceKeys.length; f++) {
    const [a, b, c] = g.corners.slice(f * 3, f * 3 + 3)
    const outer = cross(sub(g.positions[b], g.positions[a]), sub(g.positions[c], g.positions[a]))
    const inner = cross(sub(inside[b], inside[a]), sub(inside[c], inside[a]))
    if (dot(outer, inner) <= 0) reject('modifier.fold', f)
    corners.push(a + n, c + n, b + n)
    faceKeys.push('back/' + g.faceKeys[f])
    if (uv) uv.push(uv[3 * f], uv[3 * f + 2], uv[3 * f + 1])
  }
  for (const { a, b, boundary } of edges(g))
    if (boundary) {
      corners.push(a, a + n, b + n, a, b + n, b)
      faceKeys.push('wall/' + a + '/' + b + '/0', 'wall/' + a + '/' + b + '/1')
      const w = Math.hypot(...sub(g.positions[b], g.positions[a]))
      uv?.push([0, 0], [0, thickness], [w, thickness], [0, 0], [w, thickness], [w, 0])
    }
  const out = next(g, 'shell', {
    positions: [...g.positions, ...inside],
    corners,
    uv,
    faceKeys,
    pointKeys: ['front/', 'back/'].flatMap((prefix) => g.pointKeys.map((k) => prefix + k)),
  })
  validateSolid(triangles(out))
  return directions(out)
}

export function weldMesh(source: Geometry, tolerance: number): Shape {
  if (!Number.isFinite(tolerance) || tolerance < 0) reject('modifier.tolerance')
  const g = bind(source)
  const positions: Vector[] = [],
    pointKeys: string[] = []
  const cells = new Map<string, number[]>()
  const map = g.positions.map((p, i) => {
    const cell = tolerance ? p.map((v) => Math.floor(v / tolerance)) : p
    if (tolerance && !cell.every(Number.isSafeInteger)) reject('modifier.tolerance')
    let match = Infinity
    const r = tolerance ? 1 : 0
    // Traverse neighbour cells, including the ones on the far side of a
    // rounding boundary. Use the first source point within Euclidean distance.
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++)
        for (let c = -r; c <= r; c++) {
          const id = [cell[0] + a, cell[1] + b, cell[2] + c].join('/')
          for (const j of cells.get(id) ?? []) {
            if (Math.hypot(...sub(p, positions[j])) <= tolerance) match = Math.min(match, j)
          }
        }
    if (Number.isFinite(match)) return match
    const id = cell.join('/')
    if (!cells.has(id)) cells.set(id, [])
    cells.get(id)!.push(positions.length)
    pointKeys.push(g.pointKeys[i])
    return positions.push(p) - 1
  })
  if (positions.length === g.positions.length) return g
  const ids: number[] = [],
    faceKeys: string[] = []
  for (let f = 0; f < g.faceKeys.length; f++) {
    const triangle = [3 * f, 3 * f + 1, 3 * f + 2]
    if (new Set(triangle.map((i) => map[g.corners[i]])).size < 3) continue
    ids.push(...triangle)
    faceKeys.push(g.faceKeys[f])
  }
  if (!ids.length) reject('modifier.collapse')
  const take = (rows?: Vectors) => rows && ids.map((i) => rows[i])
  const retained = new Set(ids.map((i) => map[g.corners[i]]))
  const kept = positions.flatMap((_, i) => (retained.has(i) ? [i] : []))
  const remap = new Map(kept.map((v, i) => [v, i]))
  const out = next(g, 'weld:' + tolerance, {
    positions: kept.map((i) => positions[i]),
    pointKeys: kept.map((i) => pointKeys[i]),
    faceKeys,
    corners: ids.map((i) => remap.get(map[g.corners[i]])!),
    cornerKeys: ids.map((i) => g.cornerKeys[i]),
    uv: take(g.uv),
    normals: take(g.normals),
    tangents: take(g.tangents),
  })
  validateSolid(triangles(out), 'surface')
  return tolerance === 0 ? out : directions(out)
}

export function deformMesh(g: Geometry, offsets: Vectors) {
  if (!Array.isArray(offsets) || offsets.length !== g.positions.length) reject('modifier.offsets')
  return moved(
    g,
    g.positions.map((p, i) => add(p, vector(offsets[i]))),
  )
}
