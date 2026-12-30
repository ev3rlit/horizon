import { add, cross, dot, normalize, rotate, scaleVector, subtract } from '../../scene/math'
import type { Mesh, Instance } from '../../scene/types'
import { fault } from '../../ir/fault'
import type { Vec3, Point, Height, UV, GeometryOptions } from '../types'

export function reject(code: string, path: string[], message: string): never {
  const needs: Record<string, string> = {
    'budget.triangles': 'geometry.budget',
    'geometry.page': 'page.resident',
    'geometry.bounds': 'height.conservative',
  }
  throw Object.assign(fault(code, path, message, { needs: needs[code] ?? code }), { code })
}
export const triangleBudget = () =>
  reject('budget.triangles', ['budget', 'triangles'], 'Increase the geometry triangle budget')
export const vertex = (p: ArrayLike<number>, i: number): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
export const factors = (instance: Instance): Vec3 => {
  const s = instance.scale ?? 1
  return typeof s === 'number' ? [s, s, s] : s
}
export const times = (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]]
export type Cut = {
  source: Mesh
  height: Height
  edge: number
  positions: Float32Array
  normals: Float32Array
  parents: Uint32Array
  borders: readonly Border[]
  edgeDistance: (v: Vec3) => number
}
export const cuts = new WeakMap<Mesh, Cut>()
const reused = new WeakMap<Mesh, WeakMap<Height, Mesh>>()

// A linear interpolant of a function whose Hessian is bounded by H has
// error <= H*diameter^2/2 throughout a triangle, by Taylor expansion.
export function spacing(mesh: Mesh, placements: Instance[], h: Height, views: GeometryOptions['views']) {
  const [low, high] = h.bounds
  const path = ['geometry', mesh.id, 'height']
  if (
    !Number.isFinite(low) ||
    !Number.isFinite(high) ||
    low > high ||
    !Number.isFinite(h.maxEdgeM) ||
    h.maxEdgeM <= 0 ||
    !Number.isFinite(h.widthM ?? 0) ||
    (h.widthM ?? 0) < 0 ||
    !Number.isFinite(h.curvatureBound ?? 0) ||
    (h.curvatureBound ?? 0) < 0
  )
    reject(
      'geometry.bounds',
      [...path, 'rangeM'],
      'Expected finite displacement bounds, a positive edge limit and nonnegative width and curvature',
    )
  if (!h.curvatureBound) return h.maxEdgeM
  let limit = 0.00005
  let radius = 0
  for (let i = 0; i < mesh.positions.length; i += 3)
    radius = Math.max(
      radius,
      Math.hypot(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]),
    )
  radius += Math.max(Math.abs(low), Math.abs(high))
  for (const instance of placements) {
    const scale = Math.max(...factors(instance).map(Math.abs))
    limit = Math.min(limit, 0.00025 / scale)
    for (const { camera, size } of views ?? []) {
      let pitch: number
      if (camera.projection === 'orthographic') pitch = camera.height / size[1]
      else {
        const forward = rotate(camera.rotation, [0, 0, -1])
        const delta = subtract(instance.position, camera.position)
        const near = Math.max(camera.near, dot(delta, forward) - scale * radius)
        // The projective derivative also changes as the point moves in depth.
        const obliquity = Math.hypot(1, (Math.hypot(...delta) + scale * radius) / near)
        pitch = (2 * near * Math.tan(camera.fov / 2)) / (size[1] * obliquity)
      }
      limit = Math.min(limit, (0.25 * pitch) / scale)
    }
  }
  return Math.min(h.maxEdgeM, Math.sqrt((2 * limit) / h.curvatureBound))
}

// Vertices coincident at a UV or hard-normal seam retain their own corner
// attributes. Weld their rest positions before choosing displacement directions.
const pair = (a: number, b: number) => Math.min(a, b) * 0x4000000 + Math.max(a, b)
const distance2 = (a: Vec3, b: Vec3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
type Border = { a: Vec3; d: Vec3; d2: number; normal: Vec3; crease: boolean; count: number }
function topology(mesh: Mesh) {
  const ids = new Map<string, number>()
  const welded: number[] = []
  const directions: Vec3[] = []
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const key = vertex(mesh.positions, i).join('/')
    const k = ids.get(key) ?? i
    ids.set(key, k)
    welded.push(k)
    directions[k] = add(directions[k] ?? [0, 0, 0], vertex(mesh.normals, i))
  }
  const sides = new Map<number, Border>()
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const indices = [welded[mesh.indices[i]], welded[mesh.indices[i + 1]], welded[mesh.indices[i + 2]]]
    const [a, b, c] = indices.map((k) => vertex(mesh.positions, k))
    const n = normalize(cross(subtract(b, a), subtract(c, a)))
    for (let j = 0; j < 3; j++) {
      const from = indices[j],
        to = indices[(j + 1) % 3]
      if (from === to) continue
      const id = pair(from, to),
        known = sides.get(id)
      if (known) {
        known.count++
        if (dot(n, known.normal) < 0.96) known.crease = true
      } else {
        const p = vertex(mesh.positions, from),
          d = subtract(vertex(mesh.positions, to), p)
        sides.set(id, { a: p, d, d2: dot(d, d), normal: n, crease: false, count: 1 })
      }
    }
  }
  const borders = Array.from(sides.values()).filter((e) => e.count !== 2 || e.crease)
  function edgeDistance(p: Vec3) {
    let best = Infinity
    for (const { a, d, d2 } of borders) {
      const x = p[0] - a[0],
        y = p[1] - a[1],
        z = p[2] - a[2]
      const f = Math.max(0, Math.min(1, (x * d[0] + y * d[1] + z * d[2]) / d2))
      const dx = x - f * d[0],
        dy = y - f * d[1],
        dz = z - f * d[2]
      best = Math.min(best, dx * dx + dy * dy + dz * dz)
    }
    return Math.sqrt(best)
  }
  return { welded, directions, edgeDistance, borders }
}

function displace(h: Height, p: Point, edgeDistance: (p: Vec3) => number, path: string[]) {
  const sample = (q: Point) => {
    const v = h.sample(q)
    if (!Number.isFinite(v) || v < h.bounds[0] || v > h.bounds[1])
      reject('geometry.bounds', path, 'Height exceeded its declared interval')
    return v
  }
  if (!h.widthM) return sample(p)
  const axis = normalize(cross(p.normal, Math.abs(p.normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
  const other = cross(p.normal, axis)
  // Restrict taps to the closed inscribed disk at the closest panel edge.
  const d = Math.min(h.widthM / 4, p.edgeM / Math.SQRT2)
  if (!d) return sample(p)
  let sum = 0
  for (const x of [-d, d])
    for (const y of [-d, d]) {
      const rest = add(p.rest, add(scaleVector(axis, x), scaleVector(other, y)))
      sum += sample({ ...p, position: rest, rest, edgeM: edgeDistance(rest) })
    }
  return sum / 4
}

function recomputeNormals(p: Float32Array, indices: Uint32Array, rest: ArrayLike<number>) {
  const normals = new Float32Array(p.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertex(p, indices[i]),
      b = vertex(p, indices[i + 1]),
      c = vertex(p, indices[i + 2])
    const n = cross(subtract(b, a), subtract(c, a))
    for (let k = i; k < i + 3; k++) for (let j = 0; j < 3; j++) normals[3 * indices[k] + j] += n[j]
  }
  for (let i = 0; i < p.length / 3; i++)
    normals.set(normalize(vertex(normals, i), vertex(rest, i)), 3 * i)
  return normals
}

/** Subdivide only in rest space. A split decision depends on both endpoints,
 * so both incident faces always split their shared edge on the same round. */
export function refine(mesh: Mesh, id: string, height: Height, edge: number, budget: number): Mesh {
  const cached = reused.get(mesh)?.get(height)
  if (cached && cuts.get(cached)?.edge === edge && cached.id === id) {
    if (cached.indices.length / 3 > budget) triangleBudget()
    return cached
  }
  const path = ['geometry', mesh.id, 'height']
  // Reject impossible cuts before allocating dyadic refinements. Even an
  // equilateral triangle with this edge length covers only sqrt(3)*e²/4.
  let area = 0
  for (let k = 0; k < mesh.indices.length; k += 3) {
    const a = vertex(mesh.positions, mesh.indices[k])
    const b = vertex(mesh.positions, mesh.indices[k + 1])
    const c = vertex(mesh.positions, mesh.indices[k + 2])
    if (Math.max(distance2(a, b), distance2(b, c), distance2(c, a)) > (4096 * edge) ** 2)
      reject('geometry.level', path, 'Edge limit requires more than twelve splits')
    area += Math.hypot(...cross(subtract(b, a), subtract(c, a))) / 2
  }
  if (area > (budget * Math.sqrt(3) * edge ** 2) / 4) triangleBudget()
  const { welded, directions, edgeDistance, borders } = topology(mesh)
  const p = Array.from(mesh.positions),
    n = Array.from(mesh.normals)
  const uv = mesh.uvs && Array.from(mesh.uvs)
  const colors = mesh.colors && Array.from(mesh.colors)
  let triangles = Array.from(mesh.indices)
  let parents = Array.from({ length: triangles.length / 3 }, (_, i) => i)
  for (let round = 0; ; round++) {
    const split = new Map<number, number>(),
      welds = new Map<number, number>()
    const target: number[] = [],
      sources: number[] = []
    const middle = (a: number, b: number) => {
      if (distance2(vertex(p, a), vertex(p, b)) <= edge * edge) return -1
      if (round >= 12) reject('geometry.level', path, 'Edge limit requires more than twelve splits')
      const key = pair(a, b),
        existing = split.get(key)
      if (existing !== undefined) return existing
      const i = p.length / 3
      split.set(key, i)
      const interpolate = (data: number[], size: number) => {
        for (let k = 0; k < size; k++) data.push((data[size * a + k] + data[size * b + k]) / 2)
      }
      interpolate(p, 3)
      interpolate(n, 3)
      if (uv) interpolate(uv, 2)
      if (colors) interpolate(colors, 4)
      const geometric = pair(welded[a], welded[b])
      const shared = welds.get(geometric) ?? i
      welds.set(geometric, shared)
      welded.push(shared)
      if (i === shared)
        directions[i] = normalize(
          add(normalize(directions[welded[a]]), normalize(directions[welded[b]])),
        )
      return i
    }
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t],
        b = triangles[t + 1],
        c = triangles[t + 2]
      const ab = middle(a, b),
        bc = middle(b, c),
        ca = middle(c, a)
      const push = (i: number, j: number, k: number) => {
        if (sources.length >= budget) triangleBudget()
        target.push(i, j, k)
        sources.push(parents[t / 3])
      }
      function two(i: number, j: number, k: number, ij: number, jk: number) {
        push(ij, j, jk)
        if (distance2(vertex(p, i), vertex(p, jk)) < distance2(vertex(p, k), vertex(p, ij))) {
          push(i, ij, jk)
          push(i, jk, k)
        } else {
          push(i, ij, k)
          push(ij, jk, k)
        }
      }
      if (ab >= 0 && bc >= 0 && ca >= 0) {
        push(a, ab, ca)
        push(ab, b, bc)
        push(ca, bc, c)
        push(ab, bc, ca)
      } else if (ab >= 0 && bc >= 0) two(a, b, c, ab, bc)
      else if (bc >= 0 && ca >= 0) two(b, c, a, bc, ca)
      else if (ca >= 0 && ab >= 0) two(c, a, b, ca, ab)
      else if (ab >= 0) {
        push(a, ab, c)
        push(ab, b, c)
      } else if (bc >= 0) {
        push(b, bc, a)
        push(bc, c, a)
      } else if (ca >= 0) {
        push(c, ca, b)
        push(ca, a, b)
      } else push(a, b, c)
    }
    if (!split.size) break
    triangles = target
    parents = sources
  }
  const positions = new Float32Array(p.length)
  const rgba = colors
    ? new Float32Array(colors)
    : height.edgeColor
      ? new Float32Array((p.length / 3) * 4).fill(1)
      : undefined
  for (let i = 0; i < p.length / 3; i++) {
    const rest = vertex(p, i),
      normal = normalize(directions[welded[i]])
    const st: UV = uv ? [uv[2 * i], uv[2 * i + 1]] : [0, 0]
    const edgeM = edgeDistance(rest)
    const heightM = displace(height, { position: rest, rest, normal, uv: st, edgeM }, edgeDistance, path)
    const value = add(rest, scaleVector(normal, heightM))
    if (
      welded[i] !== i &&
      distance2(value, vertex(positions, welded[i])) > Math.max(1, ...value.map(Math.abs)) ** 2 * 1e-12
    )
      reject('geometry.seam', path, 'A shared edge requires matching displacement across charts')
    positions.set(welded[i] === i ? value : vertex(positions, welded[i]), 3 * i)
    if (rgba && height.edgeColor) rgba[4 * i] = Math.min(3.4e38, edgeM)
  }
  const indices = new Uint32Array(triangles)
  // Drop stale coarse indices and tangents. The scene pack derives the new tangent basis from UV.
  const result: Mesh = {
    id,
    positions,
    normals: recomputeNormals(positions, indices, n),
    indices,
    ...(uv && { uvs: new Float32Array(uv) }),
    ...(rgba && { colors: rgba }),
    ...(mesh.upload && { upload: mesh.upload }),
  }
  cuts.set(result, {
    source: mesh,
    height,
    edge,
    positions: new Float32Array(p),
    normals: new Float32Array(n),
    parents: new Uint32Array(parents),
    borders,
    edgeDistance,
  })
  if (Object.isFrozen(mesh) && Object.isFrozen(height)) {
    const store = reused.get(mesh) ?? new WeakMap<Height, Mesh>()
    store.set(height, result)
    reused.set(mesh, store)
  }
  return result
}
