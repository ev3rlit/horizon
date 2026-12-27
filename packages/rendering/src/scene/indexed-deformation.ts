/** Reuse one render vertex only where source identity and all corner channels agree. */
import { freeze } from '../ir/data'
import { fault } from '../ir/fault'
import type { Mesh } from './types'
import type { DeformationRow, DeformationSample, Deformations, VertexDeformation } from './deformation'

type Surface = Omit<DeformationSample, 'positions'>
type Binding = Omit<VertexDeformation, 'palette'>
export type IndexedDeformation = Omit<DeformationRow, 'sample' | 'vertex' | 'layout'> &
  Readonly<{
    sample: Surface
    vertex: Binding
  }>
export type IndexedFrame = Pick<DeformationSample, 'positions'> & Pick<VertexDeformation, 'palette'>

type Layout = Readonly<{
  points: number
  /** Host typed arrays shared by immutable samples. Excludes the authored JS objects. */
  bytes: number
  /** Original corner of each render vertex, and its inverse before winding. */
  representatives: Uint32Array
  remap: Uint32Array
  indices: Uint32Array
  normals: Float32Array
  tangents?: Float32Array
  uvs?: Float32Array
}>
// Only internally copied, deeply immutable rows receive a plan. Neither a
// revision string nor an externally frozen wrapper is sufficient for reuse.
const layouts = new WeakMap<DeformationRow, Layout>()
function invalid(message: string): never {
  throw fault('deformation', ['deformations', 'layout'], message)
}

function snapshot<T>(input: T): T {
  const data = structuredClone(input)
  function pin(v: unknown) {
    if (!v || typeof v !== 'object' || Object.isFrozen(v)) return
    if (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype)
      invalid('Use plain arrays and objects for an indexed deformation.')
    Object.freeze(v)
    for (const child of Object.values(v)) pin(child)
  }
  pin(data)
  return data
}

function plan(s: Surface, points: number, v?: Binding): Layout {
  const { corners, normals, tangents, uv, winding } = s
  const count = corners.length
  if (!s.key || !points || !count || count % 3 || !normals || (v?.tangents && !v.normals))
    invalid('Provide triangles and one final normal per corner.')
  if (
    winding &&
    (winding.length !== count / 3 || !Array.from(winding).every((w) => w === 1 || w === -1))
  )
    invalid('Provide a winding of +1 or -1 per triangle.')
  const channels = [
    [normals, 3],
    [tangents, 4],
    [uv, 2],
    [v?.normals, 3],
    [v?.tangents, 4],
  ] as const
  for (const [rows] of channels)
    if (rows && rows.length !== count)
      invalid('Provide each corner channel in the original corner order.')
  const representatives: number[] = []
  const remap = new Uint32Array(count)
  const seen = new Map<string, number>()
  for (let i = 0; i < count; i++) {
    const point = corners[i]
    if (!Number.isSafeInteger(point) || point < 0 || point >= points) invalid('Invalid source point.')
    // Channels have fixed widths within this plan. Preserve even signed zero
    // and tangent handedness. Never weld by a positional tolerance.
    let key = String(point)
    for (const [rows, width] of channels) {
      if (!rows) continue
      const vector = rows[i]
      if (!vector || vector.length !== width) invalid('Invalid corner width.')
      for (const n of vector) {
        if (!Number.isFinite(n)) invalid('Non-finite corner attribute.')
        key += '/' + (Object.is(n, -0) ? '-0' : n)
      }
      if (
        (width >= 3 && !(Math.hypot(vector[0], vector[1], vector[2]) > 1e-12)) ||
        (width === 4 && Math.abs(vector[3]) !== 1)
      )
        invalid('Invalid corner direction.')
    }
    let slot = seen.get(key)
    if (slot === undefined) {
      slot = representatives.length
      seen.set(key, slot)
      representatives.push(i)
    }
    remap[i] = slot
  }
  const indices = remap.slice()
  if (winding)
    for (let i = 0; i < winding.length; i++)
      if (winding[i] === -1) {
        const j = i * 3
        indices[j + 1] = remap[j + 2]
        indices[j + 2] = remap[j + 1]
      }
  function pack(rows: NonNullable<Surface['normals']>, width: number) {
    const out = new Float32Array(representatives.length * width)
    for (let i = 0; i < representatives.length; i++) out.set(rows[representatives[i]], i * width)
    return out
  }
  const arrays = {
    representatives: Uint32Array.from(representatives),
    remap,
    indices,
    normals: pack(normals, 3),
    tangents: tangents && pack(tangents, 4),
    uvs: uv && pack(uv, 2),
  }
  const bytes = Object.values(arrays).reduce((n, a) => n + (a?.byteLength ?? 0), 0)
  return { points, ...arrays, bytes }
}

/** Compile a fixed topology, corner attributes, bind positions, morphs and
 * influences once. Sample with the checked CPU positions and the current
 * palette. If directions or seams change, recompile or declare layout on the
 * new complete row. Each result is ordinary serializable deformation data. */
export function compileIndexedDeformation(input: IndexedDeformation) {
  const binding = snapshot(input)
  const layout = plan(binding.sample, binding.vertex.positions.length, binding.vertex)
  return (frame: IndexedFrame): DeformationRow => {
    const { positions, palette } = snapshot(frame)
    const row: DeformationRow = freeze({
      ...binding,
      layout: 'indexed' as const,
      sample: { ...binding.sample, positions },
      vertex: { ...binding.vertex, palette },
    })
    layouts.set(row, layout)
    return row
  }
}

export function pinDeformations(input: Deformations): Deformations {
  if (!input.instances.some((r) => r.layout !== undefined)) return freeze(structuredClone(input))
  const { instances, ...header } = input
  const rows = instances.map((row) => {
    if (row.layout === undefined) return freeze(structuredClone(row))
    if (row.layout !== 'indexed') invalid('Unknown deformation layout.')
    if (layouts.has(row)) return row
    const copy = snapshot(row)
    layouts.set(copy, plan(copy.sample, copy.sample.positions.length, copy.vertex))
    return copy
  })
  return freeze({ ...structuredClone(header), instances: rows })
}

/** A transferred world can lack the local cache. Reconstruct it from the
 * public declaration without assuming that a caller-owned row is immutable. */
export function layoutOf(row: DeformationRow) {
  if (row.layout !== 'indexed') return
  return layouts.get(row) ?? plan(row.sample, row.sample.positions.length, row.vertex)
}

export function indexedMesh(id: string, s: DeformationSample, layout: Layout): Mesh {
  if (layout.points !== s.positions.length) invalid('Source point count changed.')
  for (const p of s.positions)
    if (
      !p ||
      p.length !== 3 ||
      !Number.isFinite(p[0]) ||
      !Number.isFinite(p[1]) ||
      !Number.isFinite(p[2])
    )
      invalid('Invalid sampled position.')
  const positions = new Float32Array(layout.representatives.length * 3)
  for (const [i, corner] of layout.representatives.entries())
    positions.set(s.positions[s.corners[corner]], 3 * i)
  // A mutable Mesh must not expose the immutable plan to its consumer.
  return {
    id,
    positions,
    normals: layout.normals.slice(),
    tangents: layout.tangents?.slice(),
    uvs: layout.uvs?.slice(),
    indices: layout.indices.slice(),
  }
}
