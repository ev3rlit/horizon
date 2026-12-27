import {
  add,
  dot,
  mul,
  reject,
  sub,
  vector,
  type Geometry,
  type Vector,
} from 'everlight-engine/geometry'
import type { Influence } from './weights.js'
export type Seed = { vertexKey: string; jointKey: string }
export type SeedPoint = { jointKey: string; position: Vector }
export type BoneSegment = { jointKey: string; a: Vector; b: Vector }
export type Grid = {
  origin: Vector
  spacing: number
  size: readonly [number, number, number]
  occupied: readonly boolean[]
}
type Graph = Map<string, Map<string, number>>
type Scores = { rows: Influence[]; unassigned: string[] }
/** Assign each point to its closest joint, breaking ties by key. */
function nearest(metric: 'euclidean', g: Geometry, joints: readonly SeedPoint[]): Scores {
  if (metric !== 'euclidean') reject('skin.metric')
  const rows: Influence[] = [],
    unassigned: string[] = []
  for (const [i, vertexKey] of g.pointKeys.entries()) {
    let best = Infinity,
      jointKey = ''
    for (const j of joints) {
      const d = Math.hypot(...sub(g.positions[i], vector(j.position)))
      if (!j.jointKey || !Number.isFinite(d)) reject('skin.seed')
      if (d < best || (d === best && j.jointKey < jointKey)) {
        best = d
        jointKey = j.jointKey
      }
    }
    if (jointKey) rows.push({ vertexKey, jointKey, weight: 1 })
    else unassigned.push(vertexKey)
  }
  return { rows, unassigned }
}
/** Score points by falloff from finite bone segments including their end caps. */
function envelope(
  radii: Readonly<Record<string, number>>,
  bones: readonly BoneSegment[],
  g: Geometry,
): Scores {
  const rows: Influence[] = [],
    unassigned: string[] = []
  for (const [i, vertexKey] of g.pointKeys.entries()) {
    const sums = new Map<string, number>()
    for (const { a, b, jointKey } of bones) {
      const r = radii[jointKey],
        d = sub(vector(b), vector(a)),
        length2 = dot(d, d)
      if (!Number.isFinite(r) || r <= 0 || length2 <= 0 || !jointKey) reject('skin.envelope', jointKey)
      const t = Math.min(1, Math.max(0, dot(sub(g.positions[i], a), d) / length2))
      const distance = Math.hypot(...sub(g.positions[i], add(a, mul(d, t))))
      if (distance < r) sums.set(jointKey, Math.max(sums.get(jointKey) ?? 0, 1 - distance / r))
    }
    if (!sums.size) unassigned.push(vertexKey)
    for (const [jointKey, weight] of sums) rows.push({ jointKey, vertexKey, weight })
  }
  return { rows, unassigned }
}
function adjacency(g: Geometry): Graph {
  const graph = new Map(g.pointKeys.map((k) => [k, new Map<string, number>()]))
  for (let i = 0; i < g.corners.length; i++) {
    const a = g.corners[i],
      b = g.corners[i % 3 === 2 ? i - 2 : i + 1],
      d = Math.hypot(...sub(g.positions[a], g.positions[b]))
    if (a === b || !d) reject('skin.edge', i)
    graph.get(g.pointKeys[a])!.set(g.pointKeys[b], d)
    graph.get(g.pointKeys[b])!.set(g.pointKeys[a], d)
  }
  return graph
}
function checkSeeds(graph: Graph, seeds: readonly Seed[]) {
  const labels = new Map<string, string>()
  for (const { vertexKey, jointKey } of seeds) {
    if (!graph.has(vertexKey) || !jointKey || labels.has(vertexKey)) reject('skin.seed', vertexKey)
    labels.set(vertexKey, jointKey)
  }
  return labels
}
/** Diffuse fixed seed labels across surface edges and report unassigned islands. */
function heat(g: Geometry, seeds: readonly Seed[], bc: { passes: number; tolerance: number }) {
  const graph = adjacency(g),
    labels = checkSeeds(graph, seeds)
  if (
    !Number.isSafeInteger(bc.passes) ||
    bc.passes < 1 ||
    bc.passes > 10000 ||
    !Number.isFinite(bc.tolerance) ||
    bc.tolerance < 0
  )
    reject('skin.passes')
  const rows: Influence[] = [],
    visited = new Set<string>()
  let residual = 0
  for (const jointKey of [...new Set(labels.values())].sort()) {
    let channel = new Map(g.pointKeys.map((k) => [k, Number(labels.get(k) === jointKey)]))
    let change = 0
    for (let iter = 0; iter < bc.passes; iter++) {
      const next = new Map(channel)
      change = 0
      for (const [k, neighbors] of graph) {
        if (labels.has(k) || !neighbors.size) continue
        let total = 0,
          value = 0
        for (const [n, length] of neighbors) {
          total += 1 / length
          value += channel.get(n)! / length
        }
        next.set(k, value / total)
        change = Math.max(change, Math.abs(next.get(k)! - channel.get(k)!))
      }
      channel = next
      if (change <= bc.tolerance) break
    }
    residual = Math.max(residual, change)
    for (const [vertexKey, weight] of channel)
      if (weight > 0) {
        rows.push({ vertexKey, jointKey, weight })
        visited.add(vertexKey)
      }
  }
  return {
    rows,
    unassigned: g.pointKeys.filter((k) => !visited.has(k)),
    residual,
    converged: residual <= bc.tolerance,
  }
}
// A min heap permits repeated decreases. Stale entries are discarded on pop.
function distances(graph: Graph, starts: readonly string[]) {
  type Entry = { id: string; distance: number }
  const heap: Entry[] = [],
    cost = new Map<string, number>()
  function push(id: string, distance: number) {
    if (distance >= (cost.get(id) ?? Infinity)) return
    cost.set(id, distance)
    let i = heap.length
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heap[p].distance <= distance) break
      heap[i] = heap[p]
      i = p
    }
    heap[i] = { id, distance }
  }
  for (const k of starts) push(k, 0)
  while (heap.length) {
    const { id, distance } = heap[0],
      tail = heap.pop()!
    if (heap.length) {
      let i = 0
      while (2 * i + 1 < heap.length) {
        let j = 2 * i + 1
        if (j + 1 < heap.length && heap[j + 1].distance < heap[j].distance) j++
        if (tail.distance <= heap[j].distance) break
        heap[i] = heap[j]
        i = j
      }
      heap[i] = tail
    }
    if (cost.get(id) !== distance) continue
    for (const [k, edge] of graph.get(id)!) push(k, distance + edge)
  }
  return cost
}
function solve(graph: Graph, seeds: readonly Seed[], ids: ReadonlyMap<string, string>): Scores {
  const labels = checkSeeds(graph, seeds),
    rows: Influence[] = [],
    assigned = new Set<string>()
  for (const jointKey of [...new Set(labels.values())].sort()) {
    const cost = distances(
      graph,
      [...labels.keys()].filter((k) => labels.get(k) === jointKey),
    )
    for (const [vertexKey, k] of ids) {
      const d = cost.get(k)
      if (d === undefined || (labels.has(k) && labels.get(k) !== jointKey)) continue
      rows.push({ vertexKey, jointKey, weight: 1 / (1 + d) })
      assigned.add(vertexKey)
    }
  }
  return { rows, unassigned: [...ids.keys()].filter((k) => !assigned.has(k)) }
}
/** Generate scores from shortest paths along triangle edges. */
function geodesic(g: Geometry, seeds: readonly Seed[]) {
  return solve(adjacency(g), seeds, new Map(g.pointKeys.map((k) => [k, k])))
}
/** Propagate influence through occupied six-connected cells only. */
function voxel(grid: Grid, seeds: readonly SeedPoint[], g: Geometry) {
  const { size, spacing, occupied } = grid,
    origin = vector(grid.origin)
  const [x, y, z] = size,
    total = x * y * z
  if (
    !Number.isFinite(spacing) ||
    spacing <= 0 ||
    size.length !== 3 ||
    size.some((n) => !Number.isSafeInteger(n) || n <= 0) ||
    total > 262144 ||
    occupied.length !== total
  )
    reject('skin.grid')
  function id(p: Vector) {
    const coord = sub(vector(p), origin).map((n) => Math.floor(n / spacing))
    if (coord.some((v, i) => v < 0 || v >= size[i])) reject('skin.outside')
    return String(coord[0] + coord[1] * x + coord[2] * x * y)
  }
  const graph: Graph = new Map()
  for (let i = 0; i < total; i++)
    if (occupied[i]) {
      const adjacent = new Map<string, number>()
      const steps = [1, x, x * y]
      for (const [d, step] of steps.entries())
        for (const shift of [-1, 1]) {
          const local = (Math.floor(i / step) % size[d]) + shift,
            n = i + shift * step
          if (local >= 0 && local < size[d] && occupied[n]) adjacent.set(String(n), spacing)
        }
      graph.set(String(i), adjacent)
    }
  return solve(
    graph,
    seeds.map((s) => ({ vertexKey: id(s.position), jointKey: s.jointKey })),
    new Map(g.pointKeys.map((k, i) => [k, id(g.positions[i])])),
  )
}
/** Compute influence scores and identify unreachable points. */
export const generate = { nearest, envelope, heat, geodesic, voxel }
