import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import { compactGroup, reduceGroup } from './reduce'
import type { TerrainMesh } from '../../../packages/engine/src/adaptive'

export const terrainPageFaces = 1024
export type TerrainInput = {
  positions: Float32Array
  indices: Uint32Array
  branches?: Int32Array
  centerCount: number
  water?: number
}
export type Region = {
  outer: boolean
  bounds: [number, number, number, number, number, number]
  ids: Uint32Array
  cuts: [Uint16Array, Uint16Array, Uint16Array]
  errors: [number, number]
}
export function terrainInput(t: TerrainMesh, water?: number): TerrainInput {
  const { positions, indices } = t.surround ?? t
  return { positions, indices, branches: t.branches, centerCount: t.indices.length, water }
}

// Retain the original RTIN's contiguous subtrees. The 64 concentric rings
// are strips: partition them spatially across rings so that their interior
// vertices can be collapsed instead of locking both sides of every strip.
export function partitionTerrain(
  input: TerrainInput,
  emit: (list: Uint32Array, outer: boolean) => void,
) {
  const { positions: p, indices, branches, centerCount } = input
  let cursor = 0
  function split(node: number, end: number) {
    const size = (end - node + 1) / 2
    if (size <= terrainPageFaces) {
      const next = cursor + 3 * size
      emit(indices.subarray(cursor, next), false)
      cursor = next
      return
    }
    const right = branches![node]
    split(node + 1, right)
    split(right, end)
  }
  function spatial(start: number, end: number, outer: boolean) {
    if (start === end) return
    const n = (end - start) / 3,
      x = new Float32Array(n),
      z = new Float32Array(n)
    const ids = Uint32Array.from({ length: n }, (_, i) => i)
    for (let i = 0; i < n; i++) {
      const k = start + 3 * i,
        a = 3 * indices[k],
        b = 3 * indices[k + 1],
        c = 3 * indices[k + 2]
      x[i] = p[a] + p[b] + p[c]
      z[i] = p[a + 2] + p[b + 2] + p[c + 2]
    }
    function divide(list: Uint32Array) {
      if (list.length <= terrainPageFaces) {
        const faces = new Uint32Array(3 * list.length)
        for (let i = 0; i < list.length; i++) {
          const j = start + 3 * list[i]
          faces[i * 3] = indices[j]
          faces[i * 3 + 1] = indices[j + 1]
          faces[i * 3 + 2] = indices[j + 2]
        }
        emit(faces, outer)
        return
      }
      let x0 = Infinity,
        x1 = -Infinity,
        z0 = Infinity,
        z1 = -Infinity
      for (const i of list) {
        x0 = Math.min(x0, x[i])
        x1 = Math.max(x1, x[i])
        z0 = Math.min(z0, z[i])
        z1 = Math.max(z1, z[i])
      }
      const axis = x1 - x0 >= z1 - z0 ? x : z
      list.sort((a, b) => axis[a] - axis[b] || a - b)
      const mid = list.length >>> 1
      divide(list.subarray(0, mid))
      divide(list.subarray(mid))
    }
    divide(ids)
  }
  if (branches) {
    split(0, branches.length)
    if (cursor !== centerCount) throw Error('RTIN page coverage mismatch')
  } else spatial(0, centerCount, false)
  spatial(centerCount, indices.length, true)
}

type Group = ReturnType<typeof compactGroup>
// Keep all triangles that intersect the shore band, including wide
// triangles where neither endpoint is close to the water plane.
function coast(g: Group, level: number | undefined) {
  if (level === undefined) return
  const { indices, ids, xyz } = g
  const locks = new Set<number>(),
    faces = new Set<number>()
  const count = ids.length
  const face = (a: number, b: number, c: number) => {
    const y = xyz[3 * a + 1],
      v = xyz[3 * b + 1],
      w = xyz[3 * c + 1]
    if (Math.min(y, v, w) > level + 0.45 || Math.max(y, v, w) < level - 0.45) return -1
    if (b <= a && b <= c) return (b * count + c) * count + a
    if (c <= a && c <= b) return (c * count + a) * count + b
    return (a * count + b) * count + c
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2],
      key = face(a, b, c)
    if (key !== -1) {
      faces.add(key)
      locks.add(ids[a])
      locks.add(ids[b])
      locks.add(ids[c])
    }
  }
  if (!faces.size) return
  return {
    protect: (id: number) => locks.has(id),
    same: (cut: Uint32Array) => {
      let matches = 0
      for (let i = 0; i < cut.length; i += 3) {
        const k = face(cut[i], cut[i + 1], cut[i + 2])
        if (k < 0) continue
        if (!faces.has(k)) return false
        matches++
      }
      return matches === faces.size
    },
  }
}

// Sample the height error at every original vertex in the horizontal
// projection. QEM alone can underestimate the change on steep ridges.
// A coarse face that folds over is never admitted as a terrain LOD.
function heightErrors(g: Group, b: Region['bounds']) {
  const { xyz: p, ids } = g
  const grid = 16
  const fromX = (x: number) => Math.min(grid - 1, Math.floor(((x - b[0]) * grid) / (b[3] - b[0])))
  const fromZ = (z: number) => Math.min(grid - 1, Math.floor(((z - b[2]) * grid) / (b[5] - b[2])))
  const head = new Int32Array(grid * grid).fill(-1),
    next = new Int32Array(ids.length)
  for (let i = 0; i < ids.length; i++) {
    const cell = fromZ(p[3 * i + 2]) * grid + fromX(p[3 * i])
    next[i] = head[cell]
    head[cell] = i
  }
  return (indices: Uint32Array) => {
    const visited = new Uint8Array(ids.length)
    let error = 0
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3
      const x = p[a],
        y = p[a + 1],
        z = p[a + 2],
        ux = p[b] - x,
        uz = p[b + 2] - z,
        vx = p[c] - x,
        vz = p[c + 2] - z
      const det = uz * vx - ux * vz
      if (det <= 0) return Infinity
      const u = fromX(Math.min(x, x + ux, x + vx)),
        v = fromX(Math.max(x, x + ux, x + vx))
      const f = fromZ(Math.min(z, z + uz, z + vz)),
        t = fromZ(Math.max(z, z + uz, z + vz))
      for (let j = f; j <= t; j++)
        for (let k = u; k <= v; k++) {
          for (let q = head[j * grid + k]; q !== -1; q = next[q]) {
            if (visited[q]) continue
            const dx = p[q * 3] - x,
              dz = p[q * 3 + 2] - z
            const s = (dz * vx - dx * vz) / det,
              r = (dx * uz - dz * ux) / det
            if (s < -1e-7 || r < -1e-7 || s + r > 1.0000001) continue
            visited[q] = 1
            error = Math.max(error, Math.abs(y + s * (p[b + 1] - y) + r * (p[c + 1] - y) - p[q * 3 + 1]))
          }
        }
    }
    return visited.includes(0) ? Infinity : error
  }
}
function region(input: TerrainInput, faces: Uint32Array, outer: boolean): Region {
  const group = compactGroup(input.positions, [faces])
  const { ids, xyz, indices } = group
  const bounds: Region['bounds'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (let i = 0; i < xyz.length; i++) {
    const j = i % 3
    bounds[j] = Math.min(bounds[j], xyz[i])
    bounds[j + 3] = Math.max(bounds[j + 3], xyz[i])
  }
  const shore = coast(group, input.water)
  const sample = heightErrors(group, bounds)
  // Compress only the metric used to rank collapses. In steep mountain
  // ranges an unconstrained 3D simplifier often crosses a ridge in plan
  // view. Retry flatter if necessary, retain original coordinates for
  // validation, projection error and rendering in all cases.
  const planar = { ...group, xyz: xyz.slice() }
  const fine = { index: Uint16Array.from(indices), error: 0 }
  function lod(ratio: number, next: typeof fine) {
    for (const weight of [0.2, 0.025]) {
      for (let i = 1; i < xyz.length; i += 3) planar.xyz[i] = xyz[i] * weight
      const { coarse } = reduceGroup(MeshoptSimplifier, planar, ratio, shore?.protect)
      if (coarse.length >= next.index.length || (shore && !shore.same(coarse))) continue
      const measured = sample(coarse)
      if (Number.isFinite(measured))
        return { index: Uint16Array.from(coarse), error: Math.max(measured, next.error) }
    }
    return next
  }
  const mid = lod(0.5, fine),
    low = lod(0.19, mid)
  return { outer, bounds, ids, cuts: [low.index, mid.index, fine.index], errors: [low.error, mid.error] }
}
export async function buildTerrainPlan(input: TerrainInput) {
  await MeshoptSimplifier.ready
  const pages: Region[] = []
  partitionTerrain(input, (faces, outer) => pages.push(region(input, faces, outer)))
  return pages
}
