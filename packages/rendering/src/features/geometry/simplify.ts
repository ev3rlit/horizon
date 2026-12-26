import type { Mesh } from '../../scene/types'

/** Simplifying meshes for levels of detail. It is plain code without a GPU, so it also runs in a
 * worker or while assets are built. */

export type LevelOptions = Readonly<{
  /** Triangles of each level, as a share of the level before it. Default 0.4. */
  ratio?: number
  /** Most levels besides the finest. Default 5. */
  levels?: number
  /** No level gets fewer triangles. Default 12. */
  minimumTriangles?: number
  /** Metres that a full turn of the shading normal counts, per metre of the size of the mesh.
   * Higher values keep creases and curvature longer. Default 0.02. */
  normalWeight?: number
}>
type Level = Readonly<{ indices: Uint32Array; error: number }>

/** Returns the mesh with coarser levels that share its vertices, for `Mesh.levels`. The error of a
 * level is the largest distance of an original vertex from it, m. */
export function withLevels(mesh: Mesh, options: LevelOptions = {}): Mesh {
  const { ratio = 0.4, levels = 5, minimumTriangles = 12, normalWeight = 0.02 } = options
  const result: Level[] = []
  let indices = mesh.indices
  let error = 0
  for (let i = 0; i < levels; i++) {
    const target = Math.max(minimumTriangles, Math.floor((indices.length / 3) * ratio))
    const next = simplifyIndices(mesh, indices, target, normalWeight)
    // A level that saves little costs a draw call and another transition.
    if (next.length > indices.length * 0.85) break
    indices = next
    error = Math.max(error, surfaceDistance(mesh, indices))
    result.push({ indices, error })
  }
  return { ...mesh, levels: result }
}

/** Symmetric 4 x 4 matrix of a sum of squared plane distances: Garland and Heckbert 1997. */
const quadric = 10
function addPlane(q: Float64Array, at: number, n: readonly number[], d: number, w: number) {
  const [a, b, c] = n
  const terms = [a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d]
  for (let i = 0; i < quadric; i++) q[at + i] += terms[i] * w
}
function errorAt(q: Float64Array, a: number, b: number, x: number, y: number, z: number): number {
  return (
    (q[a] + q[b]) * x * x +
    2 * (q[a + 1] + q[b + 1]) * x * y +
    2 * (q[a + 2] + q[b + 2]) * x * z +
    2 * (q[a + 3] + q[b + 3]) * x +
    (q[a + 4] + q[b + 4]) * y * y +
    2 * (q[a + 5] + q[b + 5]) * y * z +
    2 * (q[a + 6] + q[b + 6]) * y +
    (q[a + 7] + q[b + 7]) * z * z +
    2 * (q[a + 8] + q[b + 8]) * z +
    (q[a + 9] + q[b + 9])
  )
}

/** Collapses edges onto one of their ends until `target` triangles are left or nothing can go
 * without a fold or a hole. */
export function simplifyIndices(
  mesh: Pick<Mesh, 'positions' | 'normals' | 'uvs'>,
  indices: Uint32Array,
  target: number,
  normalWeight = 0.02,
): Uint32Array {
  const { positions, normals, uvs } = mesh
  const { point, points } = weld(positions)
  const at = (p: number) => [
    positions[points[p] * 3],
    positions[points[p] * 3 + 1],
    positions[points[p] * 3 + 2],
  ]
  const corners = Uint32Array.from(indices)
  const alive = new Uint8Array(corners.length / 3).fill(1)
  const around: Set<number>[] = points.map(() => new Set())
  let left = 0
  for (let t = 0; t < alive.length; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => point[corners[t * 3 + k]])
    if (a === b || b === c || a === c) alive[t] = 0
    else {
      left++
      for (const p of [a, b, c]) around[p].add(t)
    }
  }
  const pointsOf = (t: number) => [
    point[corners[t * 3]],
    point[corners[t * 3 + 1]],
    point[corners[t * 3 + 2]],
  ]
  const normalOf = (a: readonly number[], b: readonly number[], c: readonly number[]) => {
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
  }

  const quadrics = new Float64Array(points.length * quadric)
  const edges = new Map<string, number>()
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`)
  let size = 0
  for (let t = 0; t < alive.length; t++) {
    if (!alive[t]) continue
    const ids = pointsOf(t)
    const [a, b, c] = ids.map(at)
    const n = normalOf(a, b, c)
    const double = Math.hypot(n[0], n[1], n[2])
    if (double === 0) continue
    const unit = n.map((v) => v / double)
    const d = -(unit[0] * a[0] + unit[1] * a[1] + unit[2] * a[2])
    for (const p of ids) addPlane(quadrics, p * quadric, unit, d, double / 2)
    for (let k = 0; k < 3; k++) {
      const edge = key(ids[k], ids[(k + 1) % 3])
      edges.set(edge, (edges.get(edge) ?? 0) + 1)
    }
    size = Math.max(size, ...a.map(Math.abs))
  }
  // An edge with one triangle is a border. A steep plane through it keeps the outline.
  const border = new Uint8Array(points.length)
  for (let t = 0; t < alive.length; t++) {
    if (!alive[t]) continue
    const ids = pointsOf(t)
    const [a, b, c] = ids.map(at)
    const n = normalOf(a, b, c)
    for (let k = 0; k < 3; k++) {
      const [p, q] = [ids[k], ids[(k + 1) % 3]]
      if (edges.get(key(p, q)) === 2) continue
      border[p] = border[q] = 1
      const [from, to] = [at(p), at(q)]
      const along = to.map((v, i) => v - from[i])
      const wall = [
        along[1] * n[2] - along[2] * n[1],
        along[2] * n[0] - along[0] * n[2],
        along[0] * n[1] - along[1] * n[0],
      ]
      const length = Math.hypot(...wall)
      if (length === 0) continue
      const unit = wall.map((v) => v / length)
      const d = -(unit[0] * from[0] + unit[1] * from[1] + unit[2] * from[2])
      const weight = 10 * (along[0] ** 2 + along[1] ** 2 + along[2] ** 2)
      addPlane(quadrics, p * quadric, unit, d, weight)
      addPlane(quadrics, q * quadric, unit, d, weight)
    }
  }

  /** Vertices of a point, which differ in normal or UV along seams. */
  const wedges: Set<number>[] = points.map(() => new Set())
  for (let t = 0; t < alive.length; t++)
    if (alive[t]) for (let k = 0; k < 3; k++) wedges[point[corners[t * 3 + k]]].add(corners[t * 3 + k])
  /** How unlike two vertices look, 0 to about 1. */
  const unlike = (a: number, b: number) => {
    let turn = 1
    for (let i = 0; i < 3; i++) turn -= normals[a * 3 + i] * normals[b * 3 + i]
    const shift = uvs ? Math.hypot(uvs[a * 2] - uvs[b * 2], uvs[a * 2 + 1] - uvs[b * 2 + 1]) : 0
    return turn / 2 + Math.min(shift, 1)
  }
  /** Where each vertex of `from` goes when its point moves onto `to`. */
  const moveWedges = (from: number, to: number) => {
    const next = new Map<number, number>()
    for (const wedge of wedges[from]) {
      let best = -1
      // A triangle on the edge tells which vertex lies on the same side of a seam.
      for (const t of around[from]) {
        const [a, b, c] = [corners[t * 3], corners[t * 3 + 1], corners[t * 3 + 2]]
        if (a !== wedge && b !== wedge && c !== wedge) continue
        const other = point[a] === to ? a : point[b] === to ? b : point[c] === to ? c : -1
        best = Math.max(best, other)
      }
      if (best < 0)
        for (const other of wedges[to])
          if (best < 0 || unlike(wedge, other) < unlike(wedge, best)) best = other
      next.set(wedge, best)
    }
    return next
  }
  const cost = (from: number, to: number) => {
    const [x, y, z] = at(to)
    const plane = Math.max(0, errorAt(quadrics, from * quadric, to * quadric, x, y, z))
    let look = 0
    const [px, py, pz] = at(from)
    const length = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2
    // Most points have one vertex, whose way is clear.
    if (wedges[from].size === 1 && wedges[to].size === 1)
      for (const a of wedges[from]) for (const b of wedges[to]) look = Math.max(0, unlike(a, b))
    else for (const [a, b] of moveWedges(from, to)) look = Math.max(look, unlike(a, b))
    // A seam that runs across the edge would tear, so it costs as much as a visible bump.
    const split = wedges[from].size > wedges[to].size ? 1 : 0
    return plane + (look * normalWeight + split * 0.05) * size * size * 0.05 + length * 1e-9
  }
  /** Whether a collapse would turn a triangle over or join what does not touch. */
  const breaks = (from: number, to: number) => {
    if (border[from] && (!border[to] || shared(from, to).length !== 1)) return true
    const mine = new Set<number>()
    for (const t of around[from]) for (const p of pointsOf(t)) if (p !== from) mine.add(p)
    const common = new Set<number>()
    for (const t of around[to]) for (const p of pointsOf(t)) if (p !== to && mine.has(p)) common.add(p)
    if (common.size > shared(from, to).length) return true
    for (const t of around[from]) {
      const ids = pointsOf(t)
      if (ids.includes(to)) continue
      const old = ids.map(at)
      const now = ids.map((p) => at(p === from ? to : p))
      const a = normalOf(old[0], old[1], old[2])
      const b = normalOf(now[0], now[1], now[2])
      const [la, lb] = [Math.hypot(...a), Math.hypot(...b)]
      if (lb < 1e-12 * size * size) return true
      if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < 0.2 * la * lb) return true
    }
    return false
  }
  const shared = (a: number, b: number) => [...around[a]].filter((t) => around[b].has(t))

  const queue = createQueue()
  const version = new Uint32Array(points.length)
  const push = (a: number, b: number) => {
    const [there, back] = [cost(a, b), cost(b, a)]
    queue.push(there, a, b, version[a] + version[b])
    queue.push(back, b, a, version[a] + version[b])
  }
  for (const edge of edges.keys()) {
    const [a, b] = edge.split(',').map(Number)
    push(a, b)
  }
  while (left > target + 1) {
    const item = queue.pop()
    if (!item) break
    const { from, to, stamp } = item
    if (!around[from].size || !around[to].size || stamp !== version[from] + version[to]) continue
    if (!shared(from, to).length || breaks(from, to)) continue
    const moved = moveWedges(from, to)
    for (const t of [...around[from]]) {
      const ids = pointsOf(t)
      if (ids.includes(to)) {
        alive[t] = 0
        left--
        for (const p of ids) around[p].delete(t)
        continue
      }
      for (let k = 0; k < 3; k++) {
        const next = moved.get(corners[t * 3 + k])
        if (next !== undefined) corners[t * 3 + k] = next
      }
      around[to].add(t)
    }
    around[from].clear()
    for (let i = 0; i < quadric; i++) quadrics[to * quadric + i] += quadrics[from * quadric + i]
    version[to] += version[from] + 1
    const neighbours = new Set<number>()
    for (const t of around[to]) for (const p of pointsOf(t)) if (p !== to) neighbours.add(p)
    for (const p of neighbours) push(to, p)
  }
  const out = new Uint32Array(left * 3)
  let n = 0
  for (let t = 0; t < alive.length; t++)
    if (alive[t]) for (let k = 0; k < 3; k++) out[n++] = corners[t * 3 + k]
  return out
}

/** Gives vertices at the same place one number. Both sides of a seam may differ by rounding. */
function weld(positions: Float32Array) {
  const point = new Uint32Array(positions.length / 3)
  const points: number[] = []
  const known = new Map<string, number>()
  let size = 0
  for (const value of positions) size = Math.max(size, Math.abs(value))
  const step = (size || 1) / 2 ** 20
  for (let v = 0; v < point.length; v++) {
    // Adding 0 turns -0 into 0.
    const place = [0, 1, 2].map((k) => Math.round(positions[v * 3 + k] / step) + 0).join()
    let p = known.get(place)
    if (p === undefined) {
      known.set(place, (p = points.length))
      points.push(v)
    }
    point[v] = p
  }
  return { point, points }
}

type Item = { cost: number; from: number; to: number; stamp: number }
/** A heap that gives the cheapest collapse. Ties go by number, so that equal meshes give equal
 * levels. */
function createQueue() {
  const heap: Item[] = []
  const before = (a: Item, b: Item) =>
    a.cost !== b.cost ? a.cost < b.cost : a.from !== b.from ? a.from < b.from : a.to < b.to
  return {
    push(cost: number, from: number, to: number, stamp: number) {
      const item = { cost, from, to, stamp }
      let i = heap.push(item) - 1
      while (i > 0) {
        const parent = (i - 1) >> 1
        if (!before(item, heap[parent])) break
        heap[i] = heap[parent]
        i = parent
      }
      heap[i] = item
    },
    pop(): Item | undefined {
      const top = heap[0]
      const last = heap.pop()
      if (!heap.length || !last) return top
      let i = 0
      for (;;) {
        let child = i * 2 + 1
        if (child >= heap.length) break
        if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++
        if (!before(heap[child], last)) break
        heap[i] = heap[child]
        i = child
      }
      heap[i] = last
      return top
    },
  }
}

/** Returns the largest distance from a vertex of the mesh to a triangle list over it, m. */
export function surfaceDistance(mesh: Pick<Mesh, 'positions'>, indices: Uint32Array): number {
  const { positions } = mesh
  const at = (v: number) => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]] as const
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    low[i % 3] = Math.min(low[i % 3], positions[i])
    high[i % 3] = Math.max(high[i % 3], positions[i])
  }
  // A grid of triangles, so that a vertex looks only at those near it.
  const cells = Math.max(1, Math.min(48, Math.ceil(Math.cbrt(indices.length / 3) * 1.5)))
  const edge = Math.max(...high.map((v, i) => v - low[i]), 1e-9) / cells
  const cellOf = (v: number, axis: number) =>
    Math.min(cells - 1, Math.max(0, Math.floor((v - low[axis]) / edge)))
  const grid = new Map<number, number[]>()
  const slot = (x: number, y: number, z: number) => x + cells * (y + cells * z)
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [0, 1, 2].map((k) => at(indices[t + k]))
    const from = [0, 1, 2].map((i) => cellOf(Math.min(...corners.map((c) => c[i])), i))
    const to = [0, 1, 2].map((i) => cellOf(Math.max(...corners.map((c) => c[i])), i))
    for (let x = from[0]; x <= to[0]; x++)
      for (let y = from[1]; y <= to[1]; y++)
        for (let z = from[2]; z <= to[2]; z++) {
          const cell = slot(x, y, z)
          const list = grid.get(cell)
          if (list) list.push(t)
          else grid.set(cell, [t])
        }
  }
  // Corners of a triangle lie on the surface.
  const used = new Uint8Array(positions.length / 3)
  for (const v of indices) used[v] = 1
  let worst = 0
  for (let v = 0; v < positions.length / 3; v++) {
    if (used[v]) continue
    const p = at(v)
    const home = p.map((value, i) => cellOf(value, i))
    let nearest = Infinity
    for (let ring = 0; ring < cells; ring++) {
      // What lies in a farther ring is at least this far away.
      if (nearest <= ((ring - 1) * edge) ** 2 && ring > 0) break
      // Only the largest distance counts, and this one can no longer exceed it.
      if (nearest <= worst) break
      for (let x = home[0] - ring; x <= home[0] + ring; x++)
        for (let y = home[1] - ring; y <= home[1] + ring; y++)
          for (let z = home[2] - ring; z <= home[2] + ring; z++) {
            const reach = Math.max(Math.abs(x - home[0]), Math.abs(y - home[1]), Math.abs(z - home[2]))
            if (reach !== ring || Math.min(x, y, z) < 0 || Math.max(x, y, z) >= cells) continue
            for (const t of grid.get(slot(x, y, z)) ?? [])
              nearest = Math.min(
                nearest,
                triangleDistance(
                  positions,
                  v * 3,
                  indices[t] * 3,
                  indices[t + 1] * 3,
                  indices[t + 2] * 3,
                ),
              )
          }
    }
    worst = Math.max(worst, nearest)
  }
  return Math.sqrt(worst)
}

/** Squared distance from a point to a triangle, all given by where they start in `of`: Ericson,
 * Real-Time Collision Detection, 5.1.5. Written out, because millions of calls make up most of the
 * time that levels take. */
function triangleDistance(of: Float32Array, p: number, a: number, b: number, c: number): number {
  const [abx, aby, abz] = [of[b] - of[a], of[b + 1] - of[a + 1], of[b + 2] - of[a + 2]]
  const [acx, acy, acz] = [of[c] - of[a], of[c + 1] - of[a + 1], of[c + 2] - of[a + 2]]
  const [apx, apy, apz] = [of[p] - of[a], of[p + 1] - of[a + 1], of[p + 2] - of[a + 2]]
  const bb = abx * abx + aby * aby + abz * abz
  const cc = acx * acx + acy * acy + acz * acz
  const bc = abx * acx + aby * acy + abz * acz
  // Without an area it is a line, and its corners may coincide.
  if (!(bb * cc - bc * bc > 0))
    return Math.min(lineDistance(of, p, a, b), lineDistance(of, p, b, c), lineDistance(of, p, c, a))
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  // The products with the ways from b and c to the point follow from those with the way from a.
  const [d3, d4, d5, d6] = [d1 - bb, d2 - bc, d1 - bc, d2 - cc]
  const [va, vb, vc] = [d3 * d6 - d5 * d4, d5 * d2 - d1 * d6, d1 * d4 - d3 * d2]
  let [s, t] = [0, 0]
  if (d1 <= 0 && d2 <= 0) {
    // The corner a.
  } else if (d3 >= 0 && d4 <= d3) s = 1
  else if (vc <= 0 && d1 >= 0 && d3 <= 0) s = d1 / (d1 - d3)
  else if (d6 >= 0 && d5 <= d6) t = 1
  else if (vb <= 0 && d2 >= 0 && d6 <= 0) t = d2 / (d2 - d6)
  else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    t = (d4 - d3) / (d4 - d3 + (d5 - d6))
    s = 1 - t
  } else {
    s = vb / (va + vb + vc)
    t = vc / (va + vb + vc)
  }
  return (apx - abx * s - acx * t) ** 2 + (apy - aby * s - acy * t) ** 2 + (apz - abz * s - acz * t) ** 2
}
function lineDistance(of: Float32Array, p: number, from: number, to: number): number {
  let [square, along] = [0, 0]
  for (let i = 0; i < 3; i++) {
    square += (of[to + i] - of[from + i]) ** 2
    along += (of[p + i] - of[from + i]) * (of[to + i] - of[from + i])
  }
  const t = Math.min(1, Math.max(0, along / (square || 1)))
  let sum = 0
  for (let i = 0; i < 3; i++) sum += (of[p + i] - of[from + i] - (of[to + i] - of[from + i]) * t) ** 2
  return sum
}
