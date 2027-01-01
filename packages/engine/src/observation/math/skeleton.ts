import { indexAt, weightAt, type Grid, type Point2 } from './grid.js'
import { components, threshold } from './neighborhood.js'
const ring: readonly Point2[] = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
]
/** Zhang–Suen two-phase parallel deletion on an 8-connected foreground. */
export function skeletonize(g: Grid, cut: number) {
  const a = threshold(g, cut)
  for (let i = 0; i < a.length; i++) if (!weightAt(g, i)) throw RangeError('skeleton.incomplete')
  let changed
  do {
    changed = false
    for (const phase of [0, 1]) {
      const remove: number[] = []
      for (let i = 0; i < a.length; i++) {
        if (!a[i]) continue
        const x = i % g.width,
          y = Math.floor(i / g.width)
        const adjacent = ring.map(([u, v]) => a[indexAt(g, x + u, y + v, 'valid')] ?? 0)
        let degree = 0,
          changes = 0
        for (let j = 0; j < 8; j++) {
          degree += adjacent[j]
          if (adjacent[j] && !adjacent[(j + 7) % 8]) changes++
        }
        if (degree < 2 || degree > 6 || changes !== 1) continue
        const [n, , e, , s, , w] = adjacent
        if (phase ? n * e * w || n * s * w : n * e * s || e * s * w) continue
        remove.push(i)
      }
      if (remove.length) changed = true
      for (const i of remove) a[i] = 0
    }
  } while (changed)
  return a
}
/** Compress degree-two chains. Adjacent branch pixels form a single vertex.
 * A diagonal is not an extra route if the corner already connects by an axial step. */
export function network(g: Grid, cut: number) {
  const a = skeletonize(g, cut),
    [dx, dy] = g.spacing ?? [1, 1]
  const adjacency = new Map<number, number[]>(),
    junctions = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) {
    if (!a[i]) continue
    const x = i % g.width,
      y = Math.floor(i / g.width),
      neighbors: number[] = []
    const at = (u: number, v: number) => indexAt(g, x + u, y + v, 'valid')
    for (const [u, v] of ring) {
      const q = at(u, v)
      if (q >= 0 && a[q] && !(u && v && (a[at(u, 0)] || a[at(0, v)]))) neighbors.push(q)
    }
    if (neighbors.length > 2) junctions[i] = 1
    adjacency.set(i, neighbors)
  }
  const { labels, count: branches } = components({ ...g, values: junctions }, 1, { connectivity: 8 })
  const vertices = new Set<number>(),
    visited = new Set<string>()
  for (const [i, neighbors] of adjacency) {
    if (neighbors.length <= 1) labels[i] = i
    if (labels[i] >= 0) vertices.add(labels[i])
  }
  const key = (a: number, b: number) => (a < b ? a + '/' + b : b + '/' + a)
  const edges: { from: number; to: number; length: number }[] = []
  function trace(i: number, j: number) {
    const from = labels[i]
    let length = 0
    while (true) {
      const id = key(i, j)
      if (visited.has(id)) return
      visited.add(id)
      length += Math.hypot(
        ((i % g.width) - (j % g.width)) * dx,
        (Math.floor(i / g.width) - Math.floor(j / g.width)) * dy,
      )
      if (labels[j] >= 0) {
        edges.push({ from, to: labels[j], length })
        return
      }
      const [u, v] = adjacency.get(j)!
      const next = u === i ? v : u
      i = j
      j = next
    }
  }
  for (const [i, neighbors] of adjacency) {
    if (labels[i] < 0) continue
    for (const j of neighbors) if (labels[j] !== labels[i]) trace(i, j)
  }
  // A connected ring contains no degree-one or branching vertex. Anchor its least index.
  for (const [i, neighbors] of adjacency) {
    if (labels[i] >= 0 || visited.has(key(i, neighbors[0]))) continue
    vertices.add(i)
    labels[i] = i
    trace(i, neighbors[0])
  }
  const parts = components({ ...g, values: a }, 1, { connectivity: 8 }).count
  const paths = edges.map((e) => e.length)
  const degrees = new Map([...vertices].map((i) => [i, 0]))
  for (const { from, to } of edges) {
    degrees.set(from, degrees.get(from)! + 1)
    degrees.set(to, degrees.get(to)! + 1)
  }
  return {
    skeleton: a,
    branches,
    vertices: [...vertices],
    degrees: [...degrees.values()],
    edges,
    paths,
    cycles: edges.length - vertices.size + parts,
    length: paths.reduce((a, b) => a + b, 0),
    junctionDensity: branches / (g.width * g.height * dx * dy),
  }
}
