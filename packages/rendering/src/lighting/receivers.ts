import type { observation } from '../engine'
import type { Version } from '../representation/planner'
import { add, dot, scaleVector, subtract } from '../scene/math'
import type { RenderWorld, Vec3 } from '../scene/types'
import { receiverGeometry } from './receivers-geometry'
import { rankReceivers, type Claim, type Priority } from './receivers-rank'
import { observeReceivers, parallel, withinChart, type Receiver } from './receivers-source'

/** One native first-hit group. Slot-to-instance remapping and camera-relative reconstruction
 * happen at the submission that issued the read, never with a newer camera or draw table. */
export type ReceiverHit = Readonly<{
  instance: number
  position: Vec3
  normal: Vec3
  area: number
  tile: number
  group: number
  face?: number
  depth?: number
  material?: string
  edgePx?: number
  errorM?: number
  covered?: boolean
  cut?: boolean
  lag?: number
}>
export type ReceiverCell = Readonly<{
  key: string
  position: Vec3
  step: number
  normal: Vec3
  anchor: Vec3
  instance: number
  u: Vec3
  v: Vec3
  level: number
  patch: string
  order: number
  origin: Vec3
  iu: number
  iv: number
  offset: number
  /** Shared with the reconstruction shader. One bit per finest corner assigned to this row. */
  mask: number
}>
export type ReceiverOptions = Readonly<{
  spacing: number
  levels: number
  placement: 'surface' | 'grid'
  priority: Priority
  maxErrorM: number
  limit?: number
  scope?: string
  generation?: number
  origin?: number
  frame?: string
  tick?: number
  grant?: observation.Grant
  /** Borrowed display pin, never advanced or released by the optional GI query. */
  read?: observation.Observation
  version?: Version
  previous?: readonly ReceiverCell[]
  /** Current world reservations only. These do not transfer votes between frames. */
  reserved?: readonly ReceiverCell[]
  cost?: (key: string) => number | undefined
}>

export { receiverIndexBytes } from './receivers-geometry'
export { bindReceiverSource } from './receivers-source'

const nearest = (x: number) => Math.ceil(x - 0.5) || 0
const grid = (x: number, s: number) => (Math.floor(x / s) + 0.5) * s
type Geometry = ReturnType<typeof receiverGeometry>

/** Reproject to the original connected patch before measuring open distance. The mesh index
 * contains both sides of every blocker and treats unknown alpha as a possible barrier. */
function place(
  scene: Geometry,
  base: Receiver,
  key: string,
  order: number,
  level: number,
  step: number,
  iu: number,
  iv: number,
  options: ReceiverOptions,
): ReceiverCell | undefined {
  const { origin, u, v, normal, patch, hit } = base
  const instance = hit.instance
  const model = scene.models[instance]
  const fit = options.maxErrorM
  function project(i: number, j: number) {
    const ref = add(origin, add(scaleVector(u, i), scaleVector(v, j)))
    const match = model.cast(ref, normal, -fit, fit)
    if (
      !match ||
      model.component(match.face) !== base.component ||
      dot(normal, model.normal(match.face)) * base.side < parallel ||
      (base.original && !withinChart(model, match.face, scaleVector(normal, base.side), origin, fit))
    )
      return
    return add(ref, scaleVector(normal, match.distance))
  }
  const anchor = project(iu * step, iv * step)
  if (!anchor) return
  const d = scene.clearance(anchor, normal, step / 2)
  const offset = Math.min(step / 8, d / 4)
  if (!(offset >= 0.02)) return
  const surface = add(anchor, scaleVector(normal, offset))
  // A parent is eligible separately for each child. A nearby break or rail can invalidate
  // one direction without borrowing support from an unrelated corner on the same plane.
  const ratio = 2 ** level
  const shift = Math.floor((ratio - 1) / 2)
  let mask = 0
  for (let y = 0; y < ratio; y++)
    for (let x = 0; x < ratio; x++) {
      const corner: Vec3 | undefined =
        x === shift && y === shift
          ? anchor
          : project(iu * step + (x - shift) * options.spacing, iv * step + (y - shift) * options.spacing)
      if (corner && (corner === anchor || scene.visible(surface, corner))) mask |= 1 << (ratio * y + x)
    }
  const position: Vec3 =
    options.placement === 'surface'
      ? surface
      : [grid(anchor[0], step), grid(anchor[1], step), grid(anchor[2], step)]
  return {
    key,
    position,
    step,
    normal,
    anchor,
    instance,
    u,
    v,
    level,
    patch,
    order,
    origin,
    iu,
    iv,
    offset,
    mask,
  }
}

const provenance = new WeakMap<
  ReceiverCell,
  { scene: Geometry; basis: string; surfaces: RenderWorld['surfaces'] }
>()

/** If two incompatible charts both claim an actual anchor, surface_shares
 * must reject the ambiguity. Do not spend a second capture there. This is
 * a scheduling veto, never evidence of a lit pixel or a visibility proof. */
export function competes(a: ReceiverCell, b: ReceiverCell, errorM: number) {
  if (a.instance !== b.instance || a.patch === b.patch || dot(a.normal, b.normal) < parallel)
    return false
  const span = subtract(a.anchor, b.anchor)
  const d2 = dot(span, span)
  const accepts = (cell: ReceiverCell) =>
    d2 <= 2 * cell.step * cell.step && Math.abs(dot(span, cell.normal)) <= errorM
  return accepts(a) || accepts(b)
}

/** All levels use the same four finest shares. A parent can cover a share once, independent
 * of residency. Physical slot, draw order, temporary face index and eye never enter the key. */
export function receive(
  world: RenderWorld,
  hits: readonly ReceiverHit[],
  options: ReceiverOptions,
): ReceiverCell[] {
  const limit = Math.min(16, options.limit ?? 16)
  const { levels, spacing } = options
  if (
    !Number.isInteger(limit) ||
    limit <= 0 ||
    !Number.isInteger(levels) ||
    levels < 1 ||
    levels > 3 ||
    !Number.isFinite(spacing) ||
    spacing <= 0
  )
    return []
  const receivers = observeReceivers(world, hits, options)
  if (!receivers.length) return []
  const scene = receiverGeometry(world)
  const basis = JSON.stringify([
    options.scope ?? world.id,
    options.generation ?? options.read?.generation ?? 1,
    options.origin ?? options.read?.originRevision ?? 0,
    options.frame ?? options.read?.frameOfReference ?? 'metres',
    spacing,
    levels,
    options.maxErrorM,
    options.placement,
  ])
  const current = (c: ReceiverCell) => {
    const old = provenance.get(c)
    return old?.scene === scene && old.basis === basis && old.surfaces === world.surfaces
  }
  const prior = new Map<string, ReceiverCell>()
  for (const c of options.previous ?? []) if (current(c)) prior.set(c.key, c)
  const reserved = (options.reserved ?? []).filter(current)
  const candidates = new Map<
    string,
    { level: number; step: number; iu: number; iv: number; order: number; cost: number | undefined }
  >()
  const placements = new Map<string, ReceiverCell | undefined>()
  const claims: Claim[] = []
  const groups = new Map<number, Receiver>()
  const corners = new Map<number, readonly [number, number]>()
  for (const r of receivers) {
    const { hit } = r
    const group = hit.tile * 4 + hit.group
    if (groups.has(group)) continue
    groups.set(group, r)
    const suffix = ':' + basis + ':' + r.patch + ':'
    const delta = subtract(r.point, r.origin)
    const x = dot(delta, r.u) / spacing,
      y = dot(delta, r.v) / spacing
    const i = Math.floor(x),
      j = Math.floor(y)
    corners.set(group, [i, j])
    for (let level = 0; level < levels; level++) {
      const ratio = 2 ** level
      const step = spacing * ratio
      for (let k = 0; k < 4; k++) {
        const a = k & 1,
          b = k >> 1
        const area = hit.area * (a ? x - i : 1 - (x - i)) * (b ? y - j : 1 - (y - j))
        if (!(area > 0)) continue
        const iu = nearest((i + a) / ratio),
          iv = nearest((j + b) / ratio)
        const key = level + suffix + iu + ':' + iv
        let candidate = candidates.get(key)
        if (!candidate) {
          candidate = {
            level,
            step,
            iu,
            iv,
            order: candidates.size,
            cost: options.cost ? options.cost(key) : 1,
          }
          candidates.set(key, candidate)
        }
        const { order, cost } = candidate
        if (cost === undefined || !(cost > 0 && Number.isFinite(cost))) continue
        claims.push({ key, order, share: group * 4 + k, area, cost })
      }
    }
  }
  let lastKey = '',
    lastGroup = -1,
    lastVisible = false
  function prove(key: string, share: string) {
    const group = Math.floor(Number(share) / 4)
    const r = groups.get(group)!
    const { order, level, step, iu, iv } = candidates.get(key)!
    if (!placements.has(key))
      placements.set(key, prior.get(key) ?? place(scene, r, key, order, level, step, iu, iv, options))
    const cell = placements.get(key)
    if (!cell) return false
    const [i, j] = corners.get(group)!
    const k = Number(share) % 4
    const ratio = 2 ** level,
      shift = Math.floor((ratio - 1) / 2)
    const x = i + (k & 1) - iu * ratio + shift,
      y = j + (k >> 1) - iv * ratio + shift
    if (!(cell.mask & (1 << (ratio * y + x)))) return false
    if (key === lastKey && group === lastGroup) return lastVisible
    const span = subtract(cell.anchor, r.point)
    // Both controls use the same logical surface ledger, then move only the capture.
    const capture =
      options.placement === 'surface'
        ? cell.position
        : add(cell.anchor, scaleVector(cell.normal, cell.offset))
    lastKey = key
    lastGroup = group
    lastVisible = dot(span, span) <= 2 * step * step + 1e-8 && scene.visible(capture, r.point)
    return lastVisible
  }
  const conflict = (a: ReceiverCell, b: ReceiverCell) => competes(a, b, options.maxErrorM)
  const free = (cell: ReceiverCell) => !reserved.some((other) => conflict(cell, other))
  const chosen = rankReceivers(
    claims,
    options.priority,
    limit,
    [...prior.keys()],
    prove,
    (key, picked) => {
      const cell = placements.get(key)!
      return free(cell) && !picked.some((k) => conflict(cell, placements.get(k)!))
    },
  )
  const selected = chosen.picked.map((key) => placements.get(key)!)
  for (const c of selected) provenance.set(c, { scene, basis, surfaces: world.surfaces })
  // Rotating tiles can have no overlap with the previous block. Retain only fully reproved
  // world cells in unused slots. Their former pixel masks never vote in the new block.
  if (selected.length < limit && claims.length)
    for (const c of prior.values()) {
      if (!candidates.has(c.key) && free(c) && !selected.some((s) => conflict(c, s))) selected.push(c)
      if (selected.length === limit) break
    }
  return selected
}
