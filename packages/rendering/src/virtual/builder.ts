/** @module Offline construction of independent, multiresolution geometry pages. */
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import { fault } from '../ir/fault'
import type { Mesh } from '../scene/types'
import { checkGeometryMesh, encodeGeometryPage, pageHash } from './codec'
import type { GeometryPage, VirtualMesh } from './types'

export type GeometryBuildOptions = Readonly<{
  /** Target full-detail patch size. Unsimplifiable patches stay whole. Defaults to 2,048. */
  leafTriangles?: number
  /** Desired triangle fraction retained per level above the leaves. Defaults to 0.25. */
  reduction?: number
}>

function bounds(indices: Uint32Array, positions: Float32Array) {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  for (const index of indices)
    for (let d = 0; d < 3; d++) {
      const v = positions[3 * index + d]
      low[d] = Math.min(low[d], v)
      high[d] = Math.max(high[d], v)
    }
  const mid = (d: number) => (low[d] + high[d]) / 2
  const center = [mid(0), mid(1), mid(2)] as const
  let radius2 = 0
  for (const index of indices) {
    const x = positions[3 * index] - center[0]
    const y = positions[3 * index + 1] - center[1]
    const z = positions[3 * index + 2] - center[2]
    radius2 = Math.max(radius2, x * x + y * y + z * z)
  }
  const extent = high.map((value, i) => value - low[i])
  return { center, radius: Math.sqrt(radius2), axis: extent.indexOf(Math.max(...extent)) }
}

// A triangle belongs to exactly one child, even if it crosses the median.
function split(indices: Uint32Array, positions: Float32Array, axis: number) {
  const triangles = indices.length / 3
  const order = Uint32Array.from({ length: triangles }, (_, i) => i * 3)
  const coordinate = (at: number) => positions[indices[at] * 3 + axis]
  const centroid = (at: number) => coordinate(at) + coordinate(at + 1) + coordinate(at + 2)
  order.sort((a, b) => centroid(a) - centroid(b) || a - b)
  const sorted = new Uint32Array(indices.length)
  for (let i = 0; i < triangles; i++) sorted.set(indices.subarray(order[i], order[i] + 3), i * 3)
  const middle = Math.floor(triangles / 2) * 3
  return [sorted.subarray(0, middle), sorted.subarray(middle)]
}

// Reindex by source vertex, never by position. Duplicated vertices at an atlas
// seam retain their own UV, normal and tangent, even on different pages.
function compact(mesh: Mesh, id: string, source: Uint32Array): Mesh {
  const local = new Map<number, number>()
  const indices = source.map((index) => {
    if (!local.has(index)) local.set(index, local.size)
    return local.get(index)!
  })
  function copy(values: Float32Array, width: number) {
    const result = new Float32Array(local.size * width)
    for (const [index, slot] of local)
      for (let i = 0; i < width; i++) result[slot * width + i] = values[index * width + i]
    return result
  }
  return {
    id,
    indices,
    positions: copy(mesh.positions, 3),
    normals: copy(mesh.normals, 3),
    ...(mesh.uvs && { uvs: copy(mesh.uvs, 2) }),
    ...(mesh.tangents && { tangents: copy(mesh.tangents, 4) }),
    ...(mesh.colors && { colors: copy(mesh.colors, 4) }),
  }
}

/** Build an offline spatial hierarchy and independent binary pages from a static mesh.
 * Each proxy refers to original vertices and locks patch borders to allow adjacent cuts. */
export async function buildVirtualMesh(source: Mesh, options: GeometryBuildOptions = {}) {
  const { leafTriangles = 2048, reduction = 0.25 } = options
  if (!Number.isSafeInteger(leafTriangles) || leafTriangles < 1 || !(reduction > 0 && reduction < 1))
    throw fault(
      'geometryBuild',
      ['geometry'],
      'Expected a positive leaf size and a reduction between zero and one.',
    )
  checkGeometryMesh(source)
  await MeshoptSimplifier.ready
  const pages: GeometryPage[] = []
  const payloads = new Map<string, Uint8Array>()
  function visit(id: string, indices: Uint32Array): GeometryPage {
    const { center, radius, axis } = bounds(indices, source.positions)
    const count = indices.length / 3
    const depth = Math.max(0, Math.ceil(Math.log2(count / leafTriangles)))
    // Simplify from the original triangles at every depth. The reported absolute
    // error is already relative to the source, so it should not be summed.
    const [simple, error] = depth
      ? MeshoptSimplifier.simplify(
          indices,
          source.positions,
          3,
          Math.max(1, Math.floor(count * reduction ** depth)) * 3,
          3.4e38,
          ['ErrorAbsolute', 'LockBorder', 'Sparse'],
        )
      : [indices, 0]
    const refine = simple.length > 0 && simple.length < indices.length
    const selected = refine ? simple : indices
    const data = encodeGeometryPage(compact(source, id, selected))
    payloads.set(id, data)
    const slot = pages.length
    const page: GeometryPage = {
      id,
      center,
      radius,
      error: 0,
      children: [],
      bytes: data.length,
      triangles: selected.length / 3,
      hash: pageHash(data),
    }
    pages.push(page)
    if (refine) {
      const children = split(indices, source.positions, axis).map((part, i) => visit(id + '.' + i, part))
      pages[slot] = {
        ...page,
        error: Math.max(error, ...children.map((c) => c.error)),
        children: children.map((c) => c.id),
      }
    }
    return pages[slot]
  }
  visit(source.id, source.indices)
  const mesh: VirtualMesh = { id: source.id, root: source.id, pages }
  return { mesh, payloads }
}
