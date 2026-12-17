import type { MeshoptSimplifier } from 'meshoptimizer'
import type { Corners } from './packed'

export type Simplifier = typeof MeshoptSimplifier

// Compact a particular group first. Running the WASM simplifier against
// every vertex of a million-face scan for every group is quadratic in size.
export function compactGroup(points: Float32Array, lists: readonly Corners[], welded?: Uint32Array) {
  const table = new Map<number, number>()
  const indices = new Uint32Array(lists.reduce((n, a) => n + a.length, 0))
  let k = 0
  for (const list of lists)
    for (const v of list) {
      let j = table.get(v)
      if (j === undefined) {
        j = table.size
        table.set(v, j)
      }
      indices[k++] = j
    }
  const ids = Uint32Array.from(table.keys()),
    xyz = new Float32Array(3 * ids.length)
  for (let i = 0; i < ids.length; i++)
    for (let a = 0; a < 3; a++) xyz[i * 3 + a] = points[ids[i] * 3 + a]
  const equal = new Map<number, number>()
  const canonical = Uint32Array.from(ids, (v, i) => {
    const x = welded ? welded[v] : v
    const found = equal.get(x)
    if (found !== undefined) return found
    equal.set(x, i)
    return i
  })
  return { ids, xyz, indices, canonical }
}

// Use a geometric boundary for locks: texture seams are split by the asset
// exporter. The signed multiplicity catches non-manifold and open edges.
export function boundaryEdges(indices: Corners, canonical: Uint32Array) {
  const edges = new Map<number, number>()
  const n = canonical.length
  for (let i = 0; i < indices.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = canonical[indices[i + j]],
        b = canonical[indices[i + ((j + 1) % 3)]]
      if (a === b) continue
      const key = Math.min(a, b) * n + Math.max(a, b)
      const count = (edges.get(key) ?? 0) + (a < b ? 1 : -1)
      if (count) edges.set(key, count)
      else edges.delete(key)
    }
  return edges
}
export function reduceGroup(
  simplify: Simplifier,
  group: ReturnType<typeof compactGroup>,
  ratio: number,
  protect?: (id: number) => boolean,
) {
  const { ids, xyz, indices, canonical } = group
  const border = boundaryEdges(indices, canonical)
  const locks = new Uint8Array(ids.length)
  for (const k of border.keys()) locks[Math.floor(k / ids.length)] = locks[k % ids.length] = 1
  for (let i = 0; i < ids.length; i++) if (locks[canonical[i]] || protect?.(ids[i])) locks[i] = 1
  const [coarse, error] = simplify.simplifyWithAttributes(
    indices,
    xyz,
    3,
    new Float32Array(ids.length),
    1,
    [0],
    locks,
    Math.max(3, 3 * Math.floor((indices.length * ratio) / 3)),
    Infinity,
    ['LockBorder', 'ErrorAbsolute'],
  )
  if (!coarse.length || coarse.length >= indices.length) return { coarse: indices, error: 0 }
  const after = boundaryEdges(coarse, canonical)
  if (after.size !== border.size || Array.from(border).some(([key, n]) => after.get(key) !== n))
    throw Error('Simplification moved a shared boundary')
  return { coarse, error }
}
