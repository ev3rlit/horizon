/** Spatial observations of world projections and committed events. Coordinates are x,z metres. @module */
import * as op from '../../operation/index.js'
import { reject, type Region } from './source.js'
import { events, type Clock } from './temporal.js'

function extent([[x, z], [u, v]]: Region) {
  if (![x, z, u, v, u - x, v - z, (u - x) * (v - z)].every(Number.isFinite) || u <= x || v <= z)
    reject('region')
  return { x, z, u, v }
}
/** Return an Operation so the caller can count, group, or project the resulting rows in a world session. */
export function within<T extends { x: unknown; z: unknown }>(
  source: op.Operation<readonly T[]>,
  bounds: Region,
) {
  const { x, z, u, v } = extent(bounds)
  const a = op.field<number>('x'),
    b = op.field<number>('z')
  return op.collection.filter(
    source,
    op.logic.and(
      op.compare.atLeast(a, x),
      op.compare.below(a, u),
      op.compare.atLeast(b, z),
      op.compare.below(b, v),
    ),
  )
}
type Point = Readonly<{ x: number; z: number }>
export type Site = Point &
  Readonly<{
    id: string
    generation: number
    resource?: number
    influence?: { strength: number; radiusM: number }
  }>
export type Encounter = Point & Readonly<{ id: string; tick: number }>
/** One cell of a supplied navigation map, from one origin and movement policy. null cost means unreachable. */
export type Cell = Readonly<{
  open: boolean
  travelCost?: number | null
  sight?: { visible: number; tested: number }
  dwellSeconds?: number
}>
export type Survey = Readonly<{
  bounds: Region
  width: number
  height: number
  cells: readonly Cell[]
  clock: Clock
  window: readonly [number, number]
  sites: readonly Site[]
  encounters: readonly Encounter[]
}>

function nonnegative(x: number) {
  if (!Number.isFinite(x) || x < 0) reject('measure')
  return x
}
function ratio(value: number, denominator: number) {
  if (!denominator) return null
  const result = value / denominator
  if (!Number.isFinite(result)) reject('measure')
  return result
}

/** The site snapshot measures density. Events use only committed exposure. Dwell is supplied in actor-seconds over this same exposure. */
export function survey(input: Survey) {
  const { width, height, clock, window, cells } = input
  const { x, z, u, v } = extent(input.bounds)
  if (
    ![width, height, width * height].every((n) => Number.isSafeInteger(n) && n > 0) ||
    cells.length !== width * height
  )
    reject('grid')
  const dx = (u - x) / width,
    dz = (v - z) / height,
    area = dx * dz
  if (!(area > 0)) reject('region')
  if (
    ![clock.first, clock.end, clock.committedThrough].every(Number.isSafeInteger) ||
    clock.first >= clock.end ||
    !Number.isFinite(clock.hz) ||
    clock.hz <= 0 ||
    !Number.isFinite(clock.startSeconds)
  )
    reject('clock')
  const [start, end] = window
  if (!Number.isFinite(end - start) || end < start) reject('clock')
  const empty = start === end
  const observation = empty ? { exposure: 0, missing: 0 } : events(clock, [], window)
  const { exposure, missing } = observation
  const locate = (p: Point) => {
    if (![p.x, p.z].every(Number.isFinite)) reject('position')
    if (p.x < x || p.x >= u || p.z < z || p.z >= v) return -1
    return (
      Math.min(width - 1, Math.floor((p.x - x) / dx)) +
      width * Math.min(height - 1, Math.floor((p.z - z) / dz))
    )
  }
  const buckets = cells.map(() => ({
    entities: 0,
    resources: 0,
    amount: 0,
    encounters: [] as Encounter[],
  }))
  const ids = new Set<string>()
  const emitters: Site[] = []
  for (const p of input.sites) {
    if (!p.id || ids.has(p.id) || !Number.isSafeInteger(p.generation) || p.generation < 0)
      reject('entityIdentity')
    ids.add(p.id)
    const index = locate(p)
    if (p.influence) {
      if (!Number.isFinite(p.influence.strength) || !(nonnegative(p.influence.radiusM) > 0))
        reject('influence')
      emitters.push(p)
    }
    if (index < 0 || !cells[index].open) continue
    const b = buckets[index]
    b.entities++
    if (p.resource !== undefined) {
      b.resources++
      b.amount = nonnegative(b.amount + nonnegative(p.resource))
    }
  }
  const seen = new Map<string, Encounter>()
  for (const e of input.encounters) {
    if (!e.id || !Number.isSafeInteger(e.tick) || e.tick < clock.first || e.tick >= clock.end)
      reject('eventIdentity')
    if (e.tick > clock.committedThrough) continue
    const previous = seen.get(e.id)
    if (previous && (previous.x !== e.x || previous.z !== e.z || previous.tick !== e.tick))
      reject('eventIdentity')
    if (previous) continue
    seen.set(e.id, e)
    const index = locate(e)
    if (index >= 0 && cells[index].open) buckets[index].encounters.push(e)
  }
  let open = 0,
    entities = 0,
    encounters = 0,
    reached = 0,
    checked = 0
  const map = cells.map((cell, index) => {
    if (typeof cell.open !== 'boolean') reject('navigation')
    if (!cell.open) return null
    open++
    const { travelCost: cost, sight, dwellSeconds: dwell } = cell
    if (cost !== undefined) {
      checked++
      if (cost !== null) {
        nonnegative(cost)
        reached++
      }
    }
    if (
      sight &&
      (![sight.visible, sight.tested].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        sight.visible > sight.tested)
    )
      reject('sight')
    if (dwell !== undefined && nonnegative(dwell) > 0 && !exposure) reject('exposure')
    const b = buckets[index]
    const count = empty ? 0 : events(clock, b.encounters, window).count
    encounters += count
    entities += b.entities
    const cx = x + ((index % width) + 0.5) * dx,
      cz = z + (Math.floor(index / width) + 0.5) * dz
    let influence = 0
    for (const p of emitters) {
      const emitter = p.influence!
      influence += emitter.strength * Math.max(0, 1 - Math.hypot(cx - p.x, cz - p.z) / emitter.radiusM)
    }
    if (!Number.isFinite(influence)) reject('influence')
    return {
      entities: b.entities,
      entityDensity: ratio(b.entities, area),
      resources: b.resources,
      amount: b.amount,
      encounters: count,
      encounterRate: ratio(count, area * exposure),
      influence,
      activity: dwell === undefined ? null : ratio(dwell, area * exposure),
      visibility: sight ? ratio(sight.visible, sight.tested) : null,
      reachable: cost === undefined ? null : cost !== null,
      travelCost: cost ?? null,
    }
  })
  const areaM2 = open * area
  return {
    scope: clock.scope,
    generation: clock.generation,
    areaM2,
    exposure,
    missing,
    navigationCoverage: open / cells.length,
    reachability: ratio(reached, checked),
    checked,
    entities,
    entityDensity: ratio(entities, areaM2),
    encounters,
    encounterRate: ratio(encounters, areaM2 * exposure),
    map,
  }
}

/** Relative disparity of one nonnegative spatial measure for two regions. No inference about wins or enjoyment. */
export function disparity(left: number | null, right: number | null) {
  if (left === null || right === null) return null
  const scale = Math.max(nonnegative(left), nonnegative(right))
  return scale === 0 ? 0 : (left / scale - right / scale) / (left / scale + right / scale)
}
