import { fail } from '../ir/fault'
import type { Vec3 } from '../scene/types'

export type HierarchySample = Readonly<{
  /** Centre of an integration element, in world metres. */
  position: Vec3
  /** Front direction, defaults to +Z. */
  normal?: Vec3
  /** Surface area in square metres, including unlit surface. */
  area: number
  /** Linear channel luminances (cd/m²) or neutral luminance. */
  luminance: Vec3 | number
}>
export type HierarchyEdit = Partial<HierarchySample> & { readonly index: number }

/** Packed moments are unit agnostic. The consumer owns the physical quantity.
 * Never infer a radiometric value from photometric data. */
export type AreaSample = Omit<HierarchySample, 'luminance'> & { readonly value: number | Vec3 }
type AreaEdit = Partial<AreaSample> & { readonly index: number }

export function invalid(field: string, index?: number): never {
  return fail(
    'radiance.hierarchy',
    ['hierarchy', field, ...(index === undefined ? [] : [index])],
    'Invalid radiance hierarchy input or arithmetic range.',
    {},
    'runtime',
  )
}

export function unitNormal(v: Vec3) {
  if (!vector(v)) invalid('direction')
  const len = Math.hypot(...v)
  if (!Number.isFinite(len) || len === 0) invalid('direction')
  return [v[0] / len, v[1] / len, v[2] / len] as const
}
export function vector(v: Vec3) {
  return v?.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
}

// Element records: xyz, normal, area, RGB. Node records: min/max xyz and
// normal, area, lit count, three first and three second area moments.
export const width = 10,
  stride = 20
const front: Vec3 = [0, 0, 1]

function write(row: Float64Array, j: number, i: number, s: AreaSample, limit: number) {
  const { position: p, normal = front, area, value: L } = s
  if (!vector(p) || !Number.isFinite(area) || area <= 0 || area > limit) invalid('surface', i)
  if (typeof L !== 'number' && !vector(L)) invalid('value', i)
  const n = normal === front ? front : unitNormal(normal)
  row[j + 6] = area
  for (let k = 0; k < 3; k++) {
    const l = typeof L === 'number' ? L : L[k]
    if (!(l >= 0 && l * area <= limit && l * area * l <= limit)) invalid('value', i)
    row[j + k] = p[k]
    row[j + k + 3] = n[k]
    row[j + k + 7] = l
  }
}

export function vectorAt(data: Float64Array, j: number): Vec3 {
  return [data[j], data[j + 1], data[j + 2]]
}

export function store(count: number, source: (index: number) => AreaSample, leafSize: number) {
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(leafSize) || leafSize < 1)
    invalid('dimensions')
  const leaves = 2 ** Math.ceil(Math.log2(Math.ceil(count / leafSize)))
  const cells = new Float64Array(2 * leaves * stride)
  const rows = new Float64Array(count * width)
  const limit = Number.MAX_VALUE / (count * 2)
  let revision = 0
  let versions: Float64Array | undefined
  const track = () => (versions ??= new Float64Array(2 * leaves))

  function leaf(node: number) {
    const from = (node - leaves) * leafSize
    const to = Math.min(count, from + leafSize)
    const r = node * stride
    for (let k = 0; k < 6; k++) {
      cells[r + k] = Infinity
      cells[r + 6 + k] = -Infinity
    }
    cells.fill(0, r + 12, r + stride)
    for (let i = from * width; i < to * width; i += width) {
      for (let k = 0; k < 6; k++) {
        const x = rows[i + k]
        cells[r + k] = Math.min(cells[r + k], x)
        cells[r + 6 + k] = Math.max(cells[r + 6 + k], x)
      }
      const a = rows[i + 6]
      cells[r + 12] += a
      if (rows[i + 7] || rows[i + 8] || rows[i + 9]) cells[r + 13]++
      for (let k = 0; k < 3; k++) {
        const l = rows[i + 7 + k]
        cells[r + 14 + k] += a * l
        cells[r + 17 + k] += a * l * l
      }
    }
  }
  function combine(node: number) {
    const j = node * stride,
      a = 2 * j,
      b = a + stride
    for (let k = 0; k < 6; k++) {
      cells[j + k] = Math.min(cells[a + k], cells[b + k])
      cells[j + 6 + k] = Math.max(cells[a + 6 + k], cells[b + 6 + k])
    }
    for (let k = 12; k < stride; k++) cells[j + k] = cells[a + k] + cells[b + k]
  }

  for (let i = 0; i < count; i++) write(rows, i * width, i, source(i), limit)
  for (let i = leaves; i < 2 * leaves; i++) leaf(i)
  for (let i = leaves - 1; i > 0; i--) combine(i)

  function read(i: number): AreaSample {
    if (!Number.isSafeInteger(i) || i < 0 || i >= count) invalid('index', i)
    const k = i * width
    return {
      position: vectorAt(rows, k),
      normal: vectorAt(rows, k + 3),
      area: rows[k + 6],
      value: vectorAt(rows, k + 7),
    }
  }

  /** Stage every row before publishing any of them. Recompute each shared ancestor once. */
  function update(edits: readonly AreaEdit[], base: number) {
    const pending = new Float64Array(edits.length * width)
    const ids = new Set<number>()
    let dirty = new Set<number>()
    let visited = 0,
      evaluated = 0
    for (const [j, change] of edits.entries()) {
      const { index } = change
      if (ids.has(index)) invalid('duplicate', index)
      ids.add(index)
      const { area, normal, value, position } = read(index)
      write(
        pending,
        j * width,
        index,
        {
          area: change.area === undefined ? area : change.area,
          normal: change.normal === undefined ? normal : change.normal,
          position: change.position === undefined ? position : change.position,
          value: change.value === undefined ? value : change.value,
        },
        limit,
      )
      // Preserve the exact bits of unchanged normals through repeated edits.
      if (change.normal === undefined)
        pending.set(rows.subarray(index * width + 3, index * width + 6), j * width + 3)
      dirty.add(leaves + Math.floor(index / leafSize))
    }
    // Row or vector getters may have published another revision during staging.
    // Check after the last caller read, before the first write to live storage.
    if (revision !== base) invalid('stale')
    let cursor = 0
    for (const index of ids) {
      rows.set(pending.subarray(cursor, cursor + width), index * width)
      cursor += width
    }
    while (dirty.size) {
      const parents = new Set<number>()
      for (const id of dirty) {
        if (id >= leaves) {
          leaf(id)
          evaluated += Math.min(leafSize, count - (id - leaves) * leafSize)
        } else combine(id)
        if (versions) versions[id] = revision + 1
        visited++
        if (id > 1) parents.add(Math.floor(id / 2))
      }
      dirty = parents
    }
    if (ids.size) revision++
    return {
      revision,
      changed: ids.size,
      visited,
      evaluated,
      stagedBytes: pending.byteLength,
      writtenBytes: pending.byteLength + visited * (stride * 8 + (versions ? 8 : 0)),
    }
  }
  return {
    count,
    leaves,
    leafSize,
    rows,
    cells,
    read,
    /** Preserve the existing table and residency handles. Stage complete input
     * before touching the published arrays, just like a sparse update. */
    replace(source: (i: number) => AreaSample, base: number) {
      if (revision !== base) invalid('stale')
      const next = store(count, source, leafSize)
      if (revision !== base) invalid('stale')
      rows.set(next.rows)
      cells.set(next.cells)
      revision++
      versions?.fill(revision)
      return {
        revision,
        changed: count,
        visited: leaves * 2 - 1,
        evaluated: count,
        stagedBytes: next.bytes(),
        writtenBytes: next.bytes() + (versions?.byteLength ?? 0),
      }
    },
    update,
    track,
    bytes: () => cells.byteLength + rows.byteLength + (versions?.byteLength ?? 0),
    revision: () => revision,
  }
}
export type HierarchyStore = ReturnType<typeof store>
