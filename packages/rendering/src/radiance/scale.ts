/** Incrementally project a Virtualized Field cell grid onto elemental areas. @module */
import { EngineFault, type TiledField } from '../engine'
import { bandHierarchy, type BandChange, type BandElement, type HierarchyQuery } from './hierarchy'
import { invalid, width } from './hierarchy-store'
import type { TilePolicy } from './hierarchy-tiles'
import type { Vec3 } from '../scene/types'

type TileEdit = Parameters<TiledField['edit']>[0]
/** Measurements must refer to the same number of affected cells and device.
 * Staging budget counts temporary numeric stores only. */
export type EditCosts = Readonly<{
  profile: string
  stageBytes: number
  sample: { profile: string; count: number; affected: number; patchMs: number; replaceMs: number }
}>
type Geometry = Omit<BandElement, 'radiance'>

/** Tile IDs are X-fast, then each tile's cell IDs are X-fast. Each cell
 * owns one oriented, isotropic front-hemisphere element at its centre.
 * The geometry callback may place it elsewhere but must be stable across
 * unchanged world coordinates. Supply a new binding for a new band or world.
 * All edits go through the same Field owner before atomically updating the cut. */
export function tiledBandHierarchy(
  initial: TiledField,
  band: string,
  geometry: (id: number, centre: Vec3) => Geometry,
  leafSize = 32,
) {
  const { side, counts, cellM, unit } = initial.spec
  if (unit !== 'W/(m^2*sr)') invalid('unit')
  const cells = side ** 3,
    count = counts[0] * counts[1] * counts[2] * cells
  const address = ([x, y, z]: Vec3) => x + counts[0] * (y + counts[1] * z)
  const decode = (id: number, width: number, height: number): Vec3 => [
    id % width,
    Math.floor(id / width) % height,
    Math.floor(id / (width * height)),
  ]
  const pages = new Map(initial.pages.map((p) => [address(p.index), p.values]))
  if (initial.spec.missing === 'unknown' && pages.size * cells !== count) invalid('missing')
  function element(id: number, origin: Vec3, radiance: number): BandElement {
    const tile = decode(Math.floor(id / cells), counts[0], counts[1])
    const cell = decode(id % cells, side, side)
    const axis = (k: number) => origin[k] + (side * tile[k] + cell[k] + 0.5) * cellM
    return { ...geometry(id, [axis(0), axis(1), axis(2)]), radiance }
  }
  let field = initial
  const tree = bandHierarchy(
    count,
    (i) => element(i, field.spec.origin, pages.get(Math.floor(i / cells))?.[i % cells] ?? 0),
    { band, unit, leafSize },
  )
  pages.clear()
  // Geometry runs inside staging. Even an edit with no changed rows would
  // advance the Field clock without advancing the hierarchy revision.
  let editing = false
  function edit(change: TileEdit, costs?: EditCosts) {
    if (editing) invalid('reentrant')
    editing = true
    try {
      return commit(change, costs)
    } finally {
      editing = false
    }
  }
  function commit(change: TileEdit, costs?: EditCosts) {
    const previous = field
    const result = previous.edit(change)
    if (!result.ok) throw new EngineFault(result.error)
    const next = result.value
    const changes: BandChange[] = []
    const moved = next.spec.originRevision !== previous.spec.originRevision
    const affected = moved
      ? count
      : next.work.changed.reduce((n, c) => n + (c.cells === 'all' ? cells : c.cells.length), 0)
    if (costs) {
      const { profile, sample, stageBytes } = costs
      if (
        !profile ||
        !Number.isSafeInteger(stageBytes) ||
        stageBytes < 0 ||
        ![sample.patchMs, sample.replaceMs].every((ms) => Number.isFinite(ms) && ms >= 0)
      )
        invalid('profile')
      const compatible =
        sample.profile === profile && sample.count === count && sample.affected === affected
      if (affected && compatible && sample.replaceMs < sample.patchMs && tree.bytes <= stageBytes) {
        const all = new Map(next.pages.map((p) => [address(p.index), p.values]))
        const work = tree.replace((i) =>
          element(i, next.spec.origin, all.get(Math.floor(i / cells))?.[i % cells] ?? 0),
        )
        field = next
        return { method: 'replace' as const, work, fieldWork: field.work, spec: field.spec }
      }
      if (affected * width * Float64Array.BYTES_PER_ELEMENT > stageBytes) invalid('capacity')
    }
    if (moved) {
      const all = new Map(next.pages.map((p) => [address(p.index), p.values]))
      for (let index = 0; index < count; index++)
        changes.push({
          index,
          ...element(index, next.spec.origin, all.get(Math.floor(index / cells))?.[index % cells] ?? 0),
        })
    } else {
      for (const delta of next.work.changed) {
        const xyz = delta.key.split(',').map(Number)
        const index: Vec3 = [xyz[0], xyz[1], xyz[2]]
        const page = next.page(index)
        if (!page.ok) throw new EngineFault(page.error)
        const start = address(index) * cells
        const rewrite = (i: number) => changes.push({ index: start + i, radiance: page.value.values[i] })
        if (delta.cells === 'all') for (let i = 0; i < cells; i++) rewrite(i)
        else delta.cells.forEach(rewrite)
      }
    }
    if (previous !== field) invalid('stale')
    const work = tree.update(changes)
    field = next
    return { method: 'patch' as const, work, fieldWork: field.work, spec: field.spec }
  }
  function tagged<T>(before: TiledField, answer: T) {
    if (field !== before) invalid('stale')
    return { ...answer, spec: before.spec }
  }
  return {
    band,
    count,
    edit,
    get bytes() {
      return tree.bytes
    },
    get field() {
      return field
    },
    query(q: HierarchyQuery = {}) {
      return tagged(field, tree.query(q))
    },
    residency() {
      const view = tree.residency()
      let pinned: TiledField | undefined
      return {
        prepare(policy: TilePolicy, capacityBytes?: number) {
          const stats = view.prepare(policy, capacityBytes)
          pinned = field
          return { ...stats, spec: field.spec }
        },
        query(q: Omit<HierarchyQuery, 'mode' | 'costs'> = {}) {
          if (!pinned || pinned !== field) invalid('stale')
          return tagged(pinned, view.query(q))
        },
      }
    },
  }
}
