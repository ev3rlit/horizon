import { fail } from '../../ir/fault'
import { ringQuad, spatialOrder, type DirtyRange } from './patches'
import type { Mesh, Vec3 } from '../../scene/types'

export type GridRect = Readonly<{ x: number; z: number; width: number; height: number }>
export type ClipGrid = Readonly<{
  quads: number
  levels: number
  stepM: number
  origin?: readonly [number, number]
}>
export type ClipRing = Readonly<{
  level: number
  x: number
  z: number
  step: number
  generation: number
  data: Float32Array
  strips: readonly GridRect[]
}>
const wrap = (v: number, n: number) => ((v % n) + n) % n
export const mapRing = (x: number, z: number, n: number) => wrap(x, n) + n * wrap(z, n)
export function morph(p: Vec3, parent: Vec3, t: number, previous: number) {
  const move = (amount: number): Vec3 => [
    p[0] + (parent[0] - p[0]) * amount,
    p[1] + (parent[1] - p[1]) * amount,
    p[2] + (parent[2] - p[2]) * amount,
  ]
  return { position: move(t), previous: move(previous) }
}
function intersect(a: GridRect, b: GridRect): GridRect | null {
  const x = Math.max(a.x, b.x),
    z = Math.max(a.z, b.z)
  const width = Math.min(a.x + a.width, b.x + b.width) - x,
    height = Math.min(a.z + a.height, b.z + b.height) - z
  return width > 0 && height > 0 ? { x, z, width, height } : null
}
function difference(a: GridRect, b: GridRect) {
  const r = intersect(a, b)
  if (!r) return [a]
  const rows: GridRect[] = []
  if (a.z < r.z) rows.push({ ...a, height: r.z - a.z })
  const end = r.z + r.height
  if (a.z + a.height > end) rows.push({ ...a, z: end, height: a.z + a.height - end })
  if (a.x < r.x) rows.push({ ...r, x: a.x, width: r.x - a.x })
  const right = r.x + r.width
  if (a.x + a.width > right) rows.push({ ...r, x: right, width: a.x + a.width - right })
  return rows
}
/** Absolute grid coordinates. Edits are already expanded by the filter halo. */
export function updateStrips(
  n: number,
  old: readonly [number, number] | undefined,
  next: readonly [number, number],
  edits: readonly GridRect[] = [],
) {
  if (![n, ...next, ...(old ?? [])].every(Number.isSafeInteger) || n <= 0)
    fail('farClip', [], 'Invalid window.')
  const window = { x: next[0], z: next[1], width: n, height: n }
  const strips = old ? difference(window, { ...window, x: old[0], z: old[1] }) : [window]
  for (const edit of edits) {
    if (
      ![edit.x, edit.z, edit.width, edit.height].every(Number.isSafeInteger) ||
      edit.width <= 0 ||
      edit.height <= 0
    )
      fail('farClip', [], 'Expected nonempty integer edits.')
    const part = intersect(window, edit)
    if (part)
      strips.push(...strips.reduce((pending, s) => pending.flatMap((r) => difference(r, s)), [part]))
  }
  // Split at both physical wrap seams for direct rectangular subuploads.
  return strips
    .flatMap((s) => {
      const width = Math.min(s.width, n - wrap(s.x, n))
      return width === s.width
        ? [s]
        : [
            { ...s, width },
            { ...s, x: s.x + width, width: s.width - width },
          ]
    })
    .flatMap((s) => {
      const height = Math.min(s.height, n - wrap(s.z, n))
      return height === s.height
        ? [s]
        : [
            { ...s, height },
            { ...s, z: s.z + height, height: s.height - height },
          ]
    })
}

export function alignedStart(eye: number, origin: number, step: number, quads: number) {
  const delta = eye - origin
  const cells = delta / (2 * step)
  const nearest = Math.round(cells)
  const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(eye), Math.abs(origin), Math.abs(delta))
  return (
    2 * (Math.abs(delta - nearest * 2 * step) <= tolerance ? nearest : Math.floor(cells)) - quads / 2
  )
}
const blend = (a: number, b: number, t: number) => a + (b - a) * t
/** An independent ring set for one consumer. All levels sample the same absolute field.
 * Updates collect values before publishing to avoid partially changing a live window. */
export function createClipmap(
  { quads: q, levels, stepM, origin: [ox, oz] = [0, 0] }: ClipGrid,
  sample: (x: number, z: number) => number,
) {
  if (
    !Number.isSafeInteger(q) ||
    q % 4 ||
    q < 16 ||
    q > 512 ||
    !Number.isSafeInteger(levels) ||
    levels < 1 ||
    levels > 32 ||
    !(stepM > 0) ||
    ![ox, oz, stepM * 2 ** levels].every(Number.isFinite)
  )
    fail('farClip', [], 'Invalid clip ring layout.')
  const n = q + 1
  const rings: ClipRing[] = []
  function update(x: number, z: number, edits: readonly GridRect[] = []) {
    const commit: (() => void)[] = []
    let updated = 0
    for (let level = levels - 1; level >= 0; level--) {
      const step = stepM * 2 ** level
      const left = alignedStart(x, ox, step, q),
        bottom = alignedStart(z, oz, step, q)
      const prev = rings[level]
      const changes: GridRect[] = []
      for (const edit of edits) {
        const i = Math.ceil((edit.x - ox) / step),
          j = Math.ceil((edit.z - oz) / step)
        const width = Math.ceil((edit.x + edit.width - ox) / step) - i,
          height = Math.ceil((edit.z + edit.height - oz) / step) - j
        if (width > 0 && height > 0) changes.push({ x: i, z: j, width, height })
      }
      const strips = updateStrips(n, prev ? [prev.x, prev.z] : undefined, [left, bottom], changes)
      const count = strips.reduce((sum, s) => sum + s.width * s.height, 0)
      updated += count
      const data = prev?.data ?? new Float32Array(n * n)
      const staged = new Float32Array(count)
      let k = 0
      for (const s of strips)
        for (let j = s.z; j < s.z + s.height; j++)
          for (let i = s.x; i < s.x + s.width; i++) {
            const y = Math.fround(sample(ox + step * i, oz + step * j))
            if (!Number.isFinite(y)) fail('farClip', [level, i, j], 'The height field must be finite.')
            staged[k++] = y
          }
      commit.push(() => {
        let start = 0
        for (const s of strips)
          for (let j = s.z; j < s.z + s.height; j++) {
            data.set(staged.subarray(start, start + s.width), mapRing(s.x, j, n))
            start += s.width
          }
        rings[level] = {
          level,
          step,
          x: left,
          z: bottom,
          strips,
          data,
          generation: (prev?.generation ?? 0) + Number(count > 0),
        }
      })
    }
    for (const apply of commit) apply()
    return updated
  }
  function vertex(l: number, i: number, j: number) {
    const r = rings[l]
    const a = r.data[mapRing(i, j, n)]
    if (l === levels - 1 || (!(i & 1) && !(j & 1))) return a
    const edge = Math.min(i - r.x, j - r.z, r.x + q - i, r.z + q - j)
    // Keep the fade out of the interior ring on small reference grids.
    const fade = Math.min(4, q / 4 - 1)
    if (edge >= fade) return a
    const b = rings[l + 1].data
    const x = Math.floor(i / 2),
      z = Math.floor(j / 2)
    const u = b[mapRing(x + (i & 1), z, n)],
      v = b[mapRing(x, z + (j & 1), n)]
    return edge === 0 ? (u + v) * 0.5 : blend(a, (u + v) * 0.5, 1 - edge / fade)
  }
  function height(x: number, z: number) {
    for (const r of rings) {
      const snapped = (v: number, o: number) => {
        const raw = (v - o) / r.step
        const nearest = Math.round(raw)
        return Math.abs(v - o - nearest * r.step) <=
          4 * Number.EPSILON * Math.max(Math.abs(o), Math.abs(v), Math.abs(v - o))
          ? nearest
          : raw
      }
      const a = snapped(x, ox),
        b = snapped(z, oz)
      if (a < r.x || b < r.z || a > r.x + q || b > r.z + q) continue
      const i = Math.min(Math.floor(a), r.x + q - 1),
        j = Math.min(Math.floor(b), r.z + q - 1)
      const u = a - i,
        v = b - j
      const p = vertex(r.level, i + 1, j),
        s = vertex(r.level, i, j + 1)
      if (u + v <= 1) return vertex(r.level, i, j) * (1 - u - v) + p * u + s * v
      return vertex(r.level, i + 1, j + 1) * (u + v - 1) + p * (1 - v) + s * (1 - u)
    }
    return fail('farClip', [], 'Outside this consumer’s ring coverage.')
  }
  const vertexOrder = spatialOrder(n)
  const quadOrder = spatialOrder(q)
  const bankOrder = spatialOrder(q / 2)
  function bankSlot(k: number) {
    const local = k % bankOrder.length
    return k - local + bankOrder[local]
  }
  const quadStart = (level: number) => (level === 0 ? 0 : q * q + ((level - 1) * q * q * 3) / 4)
  let published: Mesh | undefined
  let previous: readonly ClipRing[] = []
  // Conservative spans since the last mesh publication. Scalar index offsets
  // and vertex numbers are independent of the host's eventual packing.
  function dirtyRanges() {
    const indices: DirtyRange[] = [],
      vertices: DirtyRange[] = []
    const moved = (r: ClipRing | undefined) =>
      !!r && (previous[r.level]?.x !== r.x || previous[r.level]?.z !== r.z)
    const changed = (r: ClipRing | undefined) => !!r && previous[r.level]?.generation !== r.generation
    for (const r of rings) {
      const l = r.level
      if (moved(r) || moved(rings[l - 1]))
        indices.push({ start: quadStart(l) * 6, end: quadStart(l + 1) * 6 })
      // Position morphing reads the parent. Normals on a shared edge read
      // each immediate neighbour. Other levels can keep their previous bytes.
      if (changed(r) || changed(rings[l - 1]) || changed(rings[l + 1]))
        vertices.push({ start: l * n * n, end: (l + 1) * n * n })
    }
    return { indices, vertices }
  }
  function mesh(id: string): Mesh {
    if (!rings.length) fail('farClip', [id], 'Prepare a clipmap before reading.')
    const dirty = dirtyRanges()
    if (published && !dirty.vertices.length) {
      if (published.id !== id) published = { ...published, id }
      return published
    }
    const positions = published?.positions.slice() ?? new Float32Array(levels * n * n * 3),
      normals = published?.normals.slice() ?? new Float32Array(positions.length)
    const indices = published
      ? dirty.indices.length
        ? published.indices.slice()
        : published.indices
      : new Uint32Array(6 * quadStart(levels))
    const horizontal = (i: number) => wrap(i, n)
    const vertical = (j: number) => n * wrap(j, n)
    const affected = rings.filter((r) => dirty.vertices.some((s) => s.start === r.level * n * n))
    for (const r of affected) {
      const base = r.level * n * n
      const first = quadStart(r.level)
      const topology = dirty.indices.some((s) => s.start === first * 6)
      const child = rings[r.level - 1]
      const left = child?.x / 2,
        bottom = child?.z / 2
      for (let j = r.z; j <= r.z + q; j++)
        for (let i = r.x; i <= r.x + q; i++) {
          const k = base + vertexOrder[vertical(j) + horizontal(i)]
          positions[3 * k] = ox + i * r.step
          positions[3 * k + 1] = vertex(r.level, i, j)
          positions[3 * k + 2] = oz + j * r.step
          if (
            !topology ||
            i === r.x + q ||
            j === r.z + q ||
            (child && i >= left && i < left + q / 2 && j >= bottom && j < bottom + q / 2)
          )
            continue
          const slot = child ? bankSlot(ringQuad(q, i, j, left, bottom)) : quadOrder[mapRing(i, j, q)]
          const at = 6 * (first + slot)
          const right = base + vertexOrder[vertical(j) + horizontal(i + 1)]
          const up = base + vertexOrder[vertical(j + 1) + horizontal(i)]
          indices[at] = k
          indices[at + 1] = up
          indices[at + 2] = right
          indices[at + 3] = right
          indices[at + 4] = up
          indices[at + 5] = base + vertexOrder[vertical(j + 1) + horizontal(i + 1)]
        }
    }
    // Continuity at shared edges needs the same physical finite-difference width on both sides.
    const last = rings[levels - 1]
    const loX = ox + last.x * last.step,
      hiX = loX + q * last.step,
      loZ = oz + last.z * last.step,
      hiZ = loZ + q * last.step
    for (const r of affected) {
      const base = r.level * n * n
      const child = rings[r.level - 1]
      const left = child?.x / 2,
        bottom = child?.z / 2
      const step = 2 * r.step
      for (let j = r.z; j <= r.z + q; j++)
        for (let i = r.x; i <= r.x + q; i++) {
          const k = 3 * (base + vertexOrder[vertical(j) + horizontal(i)]),
            x = ox + i * r.step,
            z = oz + j * r.step
          // A grid edge is piecewise linear. Away from ring seams the central slope
          // over ±stepM equals that of its incident edges; no multi-ring lookup is needed.
          const inner = child && i >= left && i <= left + q / 2 && j >= bottom && j <= bottom + q / 2
          if (inner && i > left && i < left + q / 2 && j > bottom && j < bottom + q / 2) {
            // Unreferenced interior vertices are never submitted.
            normals[k] = 0
            normals[k + 1] = 1
            normals[k + 2] = 0
            continue
          }
          if (!inner && i > r.x && i < r.x + q && j > r.z && j < r.z + q) {
            const row = vertical(j),
              col = horizontal(i),
              start = 3 * base + 1
            const dx =
              (positions[start + 3 * vertexOrder[row + horizontal(i - 1)]] -
                positions[start + 3 * vertexOrder[row + horizontal(i + 1)]]) /
              step
            const dz =
              (positions[start + 3 * vertexOrder[col + vertical(j - 1)]] -
                positions[start + 3 * vertexOrder[col + vertical(j + 1)]]) /
              step
            const inv = 1 / Math.sqrt(1 + dx * dx + dz * dz)
            normals[k] = dx * inv
            normals[k + 1] = inv
            normals[k + 2] = dz * inv
            continue
          }
          const x0 = Math.max(x - stepM, loX),
            x1 = Math.min(x + stepM, hiX),
            z0 = Math.max(z - stepM, loZ),
            z1 = Math.min(z + stepM, hiZ)
          const dx = (height(x0, z) - height(x1, z)) / (x1 - x0)
          const dz = (height(x, z0) - height(x, z1)) / (z1 - z0)
          const inv = 1 / Math.hypot(dx, 1, dz)
          normals[k] = dx * inv
          normals[k + 1] = inv
          normals[k + 2] = dz * inv
        }
    }
    previous = rings.slice()
    published = { id, positions, normals, indices }
    return published
  }
  return { rings: rings as readonly ClipRing[], update, height, mesh, vertex, dirtyRanges }
}
