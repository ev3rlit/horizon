/** Area-weighted directional and irradiance queries over contiguous emitter IDs. @module */
import {
  pageCache,
  encode,
  encodeBand,
  bandIdentity,
  bandPageCache,
  type BandIdentity,
  type HierarchyData,
} from './hierarchy-pages'
import { editMethod, select, type EditCosts, type HierarchyCosts } from './hierarchy-plan'
import { residency, type Tiles } from './hierarchy-tiles'
export { tilePolicy, type TilePolicy } from './hierarchy-tiles'
export type { HierarchyManifest, BandManifest } from './hierarchy-pages'
export type { HierarchyCosts } from './hierarchy-plan'
export { visibilityFrom } from './hierarchy-visibility'
import type { Vec3 } from '../scene/types'
import {
  invalid,
  store,
  stride,
  unitNormal,
  vector,
  vectorAt,
  width,
  type HierarchySample,
  type HierarchyEdit,
} from './hierarchy-store'
export type { HierarchySample, HierarchyEdit } from './hierarchy-store'

/** The bounds include every centre in [from,to), including unlit elements. */
export type EmitterRange = Readonly<{ from: number; to: number; minimum: Vec3; maximum: Vec3 }>
export type HierarchyQuery = Readonly<{
  from?: number
  to?: number
  /** Emitter-to-observer direction. Projected intensity in cd or W/sr. */
  direction?: Vec3
  /** Illuminance in lx or irradiance in W/m² at this receiver, for the declared centre quadrature. */
  receiver?: Readonly<{ position: Vec3; normal: Vec3 }>
  /** A certificate over every member, not the visibility of a representative point.
   * Absence of the port means clear space. An unobserved range returns null. */
  visibility?: (range: EmitterRange) => number | readonly [number, number] | null
  /** Absolute per-channel tolerance for the complete answer. */
  tolerance?: number
  /** Node visits plus individual element evaluations. */
  maxVisits?: number
  mode?: 'full' | 'tree' | 'auto'
  costs?: HierarchyCosts
  /** Record half-open source intervals represented by the final tree cut. */
  trace?: boolean
}>

type Candidate = {
  node: number
  from: number
  span: number
  low: number
  high: number
  priority: number
}

function ahead(a: Candidate, b: Candidate) {
  return a.priority > b.priority || (a.priority === b.priority && a.from < b.from)
}
function push(queue: Candidate[], x: Candidate) {
  let i = queue.length
  while (i > 0) {
    const p = (i - 1) >> 1
    if (!ahead(x, queue[p])) break
    queue[i] = queue[p]
    i = p
  }
  queue[i] = x
}
function pop(queue: Candidate[]) {
  const first = queue[0],
    last = queue.pop()!
  if (queue.length > 0) {
    let i = 0
    while (2 * i + 1 < queue.length) {
      let child = 2 * i + 1
      if (child + 1 < queue.length && ahead(queue[child + 1], queue[child])) child++
      if (ahead(last, queue[child])) break
      queue[i] = queue[child]
      i = child
    }
    queue[i] = last
  }
  return first
}

function angles(input: HierarchyQuery) {
  const d = input.direction && unitNormal(input.direction)
  const r = input.receiver
  if (r && (d || !vector(r.position))) invalid('receiver')
  const n = r && unitNormal(r.normal)
  // For an elemental area a_i, the receiver transfer factor is
  // (n_i · delta)+ (-n_receiver · delta)+ / |delta|^4, delta = receiver - source.
  // Bounds on distance and both numerators are independent conservative intervals.
  return (data: Float64Array, i: number, j: number): readonly [number, number] => {
    if (!r && !d) return [1, 1]
    let low = 0,
      high = 0,
      near = 0,
      far = 0,
      facingLow = 0,
      facingHigh = 0
    for (let k = 0; k < 3; k++) {
      const lo = d ? d[k] : r!.position[k] - data[j + k]
      const hi = d ? d[k] : r!.position[k] - data[i + k]
      const a = data[i + k + 3],
        b = data[j + k + 3]
      low += Math.min(a * lo, a * hi, b * lo, b * hi)
      high += Math.max(a * lo, a * hi, b * lo, b * hi)
      if (n) {
        const min = Math.max(0, lo, -hi),
          max = Math.max(-lo, hi)
        near += min * min
        far += max * max
        facingLow += Math.min(-n[k] * lo, -n[k] * hi)
        facingHigh += Math.max(-n[k] * lo, -n[k] * hi)
      }
    }
    if (d) return [Math.max(low, 0), Math.max(high, 0)]
    if (near === 0) return [0, Infinity]
    if (!Number.isFinite(far * far) || near * near === 0) invalid('distance')
    return [
      (Math.max(low, 0) * Math.max(facingLow, 0)) / (far * far),
      (Math.max(high, 0) * Math.max(facingHigh, 0)) / (near * near),
    ]
  }
}

type Mutable = [number, number, number]
const zeros = (): Mutable => [0, 0, 0]

function integrate(s: HierarchyData, q: HierarchyQuery, pages?: Tiles) {
  if (q.mode !== undefined && !['tree', 'full', 'auto'].includes(q.mode)) invalid('mode')
  const { count, cells, rows, leafSize, leaves } = s
  const { from = 0, to = count, visibility, maxVisits = Number.MAX_SAFE_INTEGER, tolerance = 0 } = q
  if (
    ![from, to, maxVisits].every(Number.isSafeInteger) ||
    from < 0 ||
    from >= to ||
    to > count ||
    maxVisits < 0 ||
    !Number.isFinite(tolerance) ||
    tolerance < 0
  )
    invalid('query')
  const revision = s.revision()
  const mode =
    q.mode === 'auto' && q.costs
      ? select(q.costs, { revision, from, to, count, leafSize, maxVisits })
      : q.mode === 'full'
        ? 'full'
        : 'tree'
  const angular = angles(q)
  const mean = !q.direction && !q.receiver
  const ranges: { from: number; to: number }[] = []
  function include(start: number, end: number) {
    groups++
    if (q.trace) ranges.push({ from: start, to: end })
  }
  const queue: Candidate[] = []
  const midpoint = zeros(),
    radius = zeros(),
    waiting = zeros(),
    total = zeros(),
    squares = zeros()
  let visited = 0,
    evaluated = 0,
    groups = 0,
    visibilityTests = 0,
    active = 0,
    area = 0,
    singular = 0,
    missing = false,
    exhausted = false
  const groupBounds = (from: number, to: number, data: Float64Array, i: number, j: number) => {
    if (visibility) visibilityTests++
    const v = visibility
      ? visibility({ from, to, minimum: vectorAt(data, i), maximum: vectorAt(data, j) })
      : 1
    const a = typeof v === 'number' ? v : v === null ? 0 : v?.[0]
    const b = typeof v === 'number' ? v : v === null ? 1 : v?.[1]
    if (!(Number.isFinite(a) && Number.isFinite(b) && a >= 0 && a <= b && b <= 1)) invalid('visibility')
    if (b === 0) return [0, 0] as const
    const [l, h] = angular(data, i, j)
    return [a * l, b * h] as const
  }
  function sum(mass: number, k: number, a: number, b: number) {
    midpoint[k] += mass * (a + (b - a) / 2)
    radius[k] += mass * ((b - a) / 2)
  }
  function evaluate(begin: number, end: number, initial: boolean, leaf = 0) {
    const raw = pages ? pages.get(-leaf) : rows
    if (!raw) {
      missing = true
      exhausted = true
      return
    }
    const origin = pages ? (leaf - leaves) * leafSize : 0
    if (visited + end - begin > maxVisits) {
      exhausted = true
      return
    }
    evaluated += end - begin
    visited += end - begin
    for (let i = begin; i < end; i++) {
      const off = (i - origin) * width,
        a = raw[off + 6],
        rgb = off + 7
      const lit = !!(raw[rgb] || raw[rgb + 1] || raw[rgb + 2])
      if (initial) {
        area += a
        if (lit) active++
        for (let k = 0; k < 3; k++) {
          total[k] += a * raw[rgb + k]
          squares[k] += a * raw[rgb + k] * raw[rgb + k]
        }
      }
      if (!lit) continue
      if (!visibility && mean) {
        for (let k = 0; k < 3; k++) midpoint[k] += a * raw[rgb + k]
        continue
      }
      const [l, h] = groupBounds(i, i + 1, raw, off, off)
      if (!Number.isFinite(h)) {
        singular++
        continue
      }
      for (let k = 0; k < 3; k++) sum(a * raw[rgb + k], k, l, h)
    }
  }
  // Initially cover the query by disjoint whole nodes and at most two leaf tails.
  // A later split replaces exactly one contribution and never changes the measure.
  function cover(node: number, start: number, span: number, initial: boolean) {
    const end = Math.min(count, start + span)
    if (start >= end || start >= to || end <= from || exhausted) return
    if (++visited > maxVisits) {
      visited--
      exhausted = true
      return
    }
    const cell = pages ? pages.get(node) : cells
    if (!cell) {
      missing = true
      exhausted = true
      return
    }
    if (start < from || end > to) {
      if (node >= leaves) evaluate(Math.max(from, start), Math.min(to, end), true, node)
      else {
        cover(node * 2, start, span / 2, true)
        cover(node * 2 + 1, start + span / 2, span / 2, true)
      }
      return
    }
    const off = pages ? 0 : node * stride,
      rgb = off + 14
    if (initial) {
      area += cell[off + 12]
      active += cell[off + 13]
      for (let k = 0; k < 3; k++) {
        total[k] += cell[rgb + k]
        squares[k] += cell[rgb + k + 3]
      }
    }
    if (!cell[off + 13]) {
      include(start, end)
      return
    }
    const [low, high] = groupBounds(start, end, cell, off, off + 6)
    if (low === high && Number.isFinite(high)) {
      for (let k = 0; k < 3; k++) sum(cell[rgb + k], k, low, high)
      include(start, end)
      return
    }
    if (pages && !pages.has(node >= leaves ? -node : node * 2)) {
      missing = true
      if (!Number.isFinite(high)) singular++
      else for (let k = 0; k < 3; k++) sum(cell[rgb + k], k, low, high)
      include(start, end)
      return
    }
    const delta = (high - low) / 2
    if (!Number.isFinite(delta)) singular++
    else for (let k = 0; k < 3; k++) waiting[k] += cell[rgb + k] * delta
    const priority = delta * Math.max(cell[rgb], cell[rgb + 1], cell[rgb + 2])
    push(queue, { node, from: start, span, low, high, priority })
  }
  if (mode === 'full') evaluate(from, to, true)
  else cover(1, 0, leafSize * leaves, true)
  const scale = mean ? area : 1
  const budget = tolerance * scale
  while (!exhausted && queue.length) {
    if (!singular && tolerance > 0 && waiting.every((v, k) => v + radius[k] <= budget)) break
    const { node, from: start, span, low, high } = queue[0]
    const end = Math.min(start + span, count)
    // Keep the last complete partition when the next replacement cannot fit.
    if (visited + (node >= leaves ? end - start : start + span / 2 >= count ? 1 : 2) > maxVisits) break
    pop(queue)
    if (!Number.isFinite(high)) singular--
    else {
      const cell = pages ? pages.get(node)! : cells
      const off = pages ? 0 : node * stride
      for (let k = 0; k < 3; k++) waiting[k] -= cell[off + 14 + k] * ((high - low) / 2)
    }
    if (node >= leaves) evaluate(start, end, false, node)
    else {
      cover(node * 2, start, span / 2, false)
      cover(node * 2 + 1, start + span / 2, span / 2, false)
    }
  }
  // Sum the final cut from its positive terms, never certify via subtraction.
  for (const { node, low, high, from: start, span } of queue) {
    if (!Number.isFinite(high)) continue
    const cell = pages ? pages.get(node)! : cells
    const off = pages ? 0 : node * stride
    for (let k = 0; k < 3; k++) sum(cell[off + 14 + k], k, low, high)
    include(start, Math.min(count, start + span))
  }
  if (revision !== s.revision()) invalid('stale')
  const value = zeros(),
    variance = zeros()
  for (let k = 0; k < 3; k++) {
    if (!exhausted) {
      value[k] = midpoint[k] / scale
      variance[k] = Math.max(0, squares[k] / area - (total[k] / area) ** 2)
    }
    if (!Number.isFinite(value[k]) || !Number.isFinite(variance[k])) invalid('range')
  }
  const error = singular || exhausted ? Infinity : Math.max(...radius) / scale
  const reason =
    missing && error > tolerance
      ? 'residency'
      : exhausted
        ? 'budget'
        : error <= tolerance
          ? undefined
          : queue.length
            ? 'budget'
            : singular
              ? 'coincident'
              : 'visibility'
  return {
    status: reason ? ('unresolved' as const) : ('ready' as const),
    reason,
    revision,
    mode,
    // A provisional cover does not certify any skipped work for an unresolved query.
    ranges: reason ? [] : ranges,
    skipped: reason ? 0 : to - from - evaluated,
    value: value as Vec3,
    error,
    visited,
    evaluated,
    visibilityTests,
    groups: reason ? 0 : groups,
    count: to - from,
    active,
    area,
    variance: variance as Vec3,
  }
}

function photometry(s: HierarchyData, q: HierarchyQuery, pages?: Tiles) {
  const unit = q.direction ? 'cd' : q.receiver ? 'lx' : 'cd/m2'
  return { ...integrate(s, q, pages), unit }
}

/** Snapshot one row per stable ID, grouped in the caller's spatial order. A sample
 * is an elemental area. Quadrature and upstream quantization error are separate
 * from the returned cut error. Rebuilds only touched leaves and their ancestors. */
export function hierarchy(
  count: number,
  source: (index: number) => HierarchySample,
  options: { leafSize?: number } = {},
) {
  const s = store(
    count,
    (i) => {
      const { position, normal, area, luminance } = source(i)
      return { position, normal, area, value: luminance }
    },
    options.leafSize ?? 32,
  )
  return {
    count,
    leafSize: s.leafSize,
    get bytes() {
      return s.bytes()
    },
    /** Create an independent page set for a view. Each prepare returns copied
     * payload bytes and peak during the atomic handover. Queries stay within it. */
    residency: () => residency(s, photometry),
    sample(index: number): HierarchySample {
      const { value, ...geometry } = s.read(index)
      return { ...geometry, luminance: value }
    },
    update(edits: readonly HierarchyEdit[]) {
      const baseRevision = s.revision()
      return s.update(
        edits.map(({ index, area, position, normal, luminance }) => ({
          index,
          area,
          position,
          normal,
          value: luminance,
        })),
        baseRevision,
      )
    },
    revision: s.revision,
    pack: () => encode(s),
    query(q: HierarchyQuery = {}) {
      return photometry(s, q)
    },
  }
}
export type RadianceHierarchy = ReturnType<typeof hierarchy>

/** Create a byte-limited read-only cache for manifests in pinned observations. */
export function hierarchyCache(limitBytes: number) {
  return pageCache(limitBytes, photometry)
}

export type BandElement = Omit<HierarchySample, 'luminance'> & { readonly radiance: number }
export type BandChange = Partial<BandElement> & { readonly index: number }
export type BandHierarchyOptions = Readonly<{
  band: string
  unit: 'W/(m^2*sr)'
  basis?: string
  leafSize?: number
}>

function radiometry(meaning: BandIdentity) {
  return (data: HierarchyData, q: HierarchyQuery, pages?: Tiles) => {
    const result = integrate(data, q, pages)
    const unit = q.direction ? ('W/sr' as const) : q.receiver ? ('W/m^2' as const) : meaning.unit
    return { ...result, ...meaning, unit, value: result.value[0], variance: result.variance[0] }
  }
}

/** Cache only snapshots of the requested band and basis. Every read must
 * still pin the matching authorized entry, including on a warm cache hit. */
export function bandHierarchyCache(limitBytes: number, options: Omit<BandHierarchyOptions, 'leafSize'>) {
  const meaning = bandIdentity(options)
  return bandPageCache(limitBytes, meaning, radiometry(meaning))
}

/** A fixed band and fixed order of elemental emitters. A receiver result is
 * bounded relative to centre quadrature, not the continuous panel integral.
 * The three-channel storage is shared with the existing area reducer; only
 * the first channel is populated. No spectral or photometric conversion. */
export function bandHierarchy(
  count: number,
  source: (index: number) => BandElement,
  options: BandHierarchyOptions,
) {
  const { leafSize = 32, ...identity } = options
  const meaning = bandIdentity(identity)
  const run = radiometry(meaning)
  function scalar(radiance: number): Vec3 {
    if (!Number.isFinite(radiance) || radiance < 0) invalid('radiance')
    return [radiance, 0, 0]
  }
  const s = store(
    count,
    (i) => {
      const { area, position, normal, radiance } = source(i)
      return { area, position, normal, value: scalar(radiance) }
    },
    leafSize,
  )
  return {
    count,
    ...meaning,
    pack: () => encodeBand(s, meaning),
    leafSize,
    get bytes() {
      return s.bytes()
    },
    revision: s.revision,
    sample(index: number): BandElement {
      const { value, ...geometry } = s.read(index)
      return { ...geometry, radiance: typeof value === 'number' ? value : value[0] }
    },
    /** Pick a publication method before building the change list. Pass the returned
     * base revision to update or replace so a superseded plan cannot overwrite a newer edit. */
    planEdit(affected: number, costs?: EditCosts) {
      const baseRevision = s.revision()
      const method = editMethod(count, affected, s.bytes(), costs)
      if (s.revision() !== baseRevision) invalid('stale')
      return { baseRevision, method } as const
    },
    replace(source: (i: number) => BandElement, baseRevision = s.revision()) {
      return s.replace((i) => {
        const { position, normal, area, radiance } = source(i)
        return { position, normal, area, value: scalar(radiance) }
      }, baseRevision)
    },
    update(edits: readonly BandChange[], baseRevision = s.revision()) {
      if (baseRevision !== s.revision()) invalid('stale')
      const rows = edits.map((edit) => {
        if (
          Object.keys(edit).some(
            (key) => !['index', 'area', 'position', 'normal', 'radiance'].includes(key),
          )
        )
          invalid('edit')
        const { index, area, normal, position, radiance } = edit
        return {
          index,
          area,
          normal,
          position,
          value: radiance === undefined ? undefined : scalar(radiance),
        }
      })
      return s.update(rows, baseRevision)
    },
    query(q: HierarchyQuery = {}) {
      return run(s, q)
    },
    residency: () => residency(s, run),
  }
}
export type BandHierarchy = ReturnType<typeof bandHierarchy>
