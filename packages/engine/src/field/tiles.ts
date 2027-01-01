import { z } from 'zod'
import { digest, digestWithSuffix } from '../bundle/data.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { unitSchema } from '../units/catalog.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import { valid, type Observation } from '../observation/index.js'
import { registerReader, registerTiles, resolveRevision } from '../observation/revisions.js'
import { Directory } from '../observation/directory.js'
import { NumericDrafts } from '../observation/draft.js'
import { periodicCell } from './periodic.js'
import { sampleCount, type Samples } from './buffer.js'
import type { Triple } from './meaning.js'
import type { Provider } from './reader.js'

const integer = z.int().nonnegative()
const positive = z.int().positive()
const vec = z.tuple([z.number(), z.number(), z.number()])
const scope = z.strictObject({ id, generation: integer })
const specSchema = z.strictObject({
  scope,
  revision: integer,
  at: integer,
  originRevision: integer,
  origin: vec,
  counts: z.tuple([positive, positive, positive]),
  side: positive,
  cellM: z.number().positive(),
  unit: unitSchema,
  missing: z.enum(['zero', 'unknown']),
})
export type TileSpec = Readonly<
  Omit<z.output<typeof specSchema>, 'origin' | 'counts'> & {
    origin: Triple
    /** Number of equal, cubic tiles along X, Y and Z. */
    counts: Triple
  }
>
export type FieldTile = Readonly<{ index: Triple; values: readonly number[] }>
/** Contiguous X-fast window in integer cell coordinates, detached on publication. */
export type TileRegion = Readonly<{ start: Triple; size: Triple; values: Samples }>
export type TileInput = readonly FieldTile[] | TileRegion
export type TileChange = Readonly<{ key: string; cells: 'all' | readonly number[] }>
export type TileWork = Readonly<{
  /** Input cells, numeric slots allocated and retained, changed cells and invalidated summary nodes. */
  inspected: number
  allocated: number
  retained: number
  cells: number
  summaries: number
  changed: readonly TileChange[]
}>
type PeriodicEdit = Readonly<
  { periodicX: number } & ({ start: Triple; size: Triple } | { start?: never; size?: never })
>
export type TileEdit = Readonly<
  Pick<TileSpec, 'scope' | 'at' | 'unit'> & {
    baseRevision: number
    /** Advance periodic X rows within a fully resident mass or density window.
     * Omit both coordinates for the whole grid. No writable buffer escapes. */
    pages: TileInput | PeriodicEdit
    origin?: Triple
  }
>
export type TileSummary = Readonly<{
  count: number
  min: number
  max: number
  sum: number
  mean: number
}>
export type TilePage = Readonly<{
  unit: TileSpec['unit']
  cellM: number
  size: Triple
  origin: Triple
  values: readonly number[]
}>
export type TiledField = Readonly<{
  spec: TileSpec
  /** Pin this descriptor in Observation. A second data set at the same revision has a different key. */
  reference: Readonly<{ spec: TileSpec; digest: string }>
  pages: readonly FieldTile[]
  /** Level zero is one tile. Each higher level joins up to eight siblings. */
  levels: number
  work: TileWork
  sample(point: Triple): Result<number>
  summary(level: number, index: Triple): Result<TileSummary>
  page(index: Triple): Result<TilePage>
  edit(change: TileEdit): Result<TiledField>
  provider(owner: string, observation: Observation, channel: string): Result<Provider>
}>
const axes = [0, 1, 2] as const
const tuple = (f: (k: 0 | 1 | 2) => number): Triple => [f(0), f(1), f(2)]
const address = (p: Triple) => p.join(',')
function fail(code: string): never {
  throw new EngineFault(issue('field.' + code, { kind: 'rejection' }))
}
function check(index: Triple, count: Triple) {
  if (
    index.length !== 3 ||
    !axes.every((i) => Number.isSafeInteger(index[i]) && index[i] >= 0 && index[i] < count[i])
  )
    fail('axes')
}
function value<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
type PartialSummary = { count: number; min: number; max: number; sum: number }
const reductions = new WeakMap<FieldTile, PartialSummary>()
const digests = new WeakMap<FieldTile, string>()
type Payload = { values: readonly number[]; summary: PartialSummary }

// Preserve the original wire format exactly. Text lives only for this lookup.
// Distinct locations sharing a value page still have different content hashes.
function content(ordered: readonly FieldTile[]) {
  let previous: readonly number[] | undefined
  let withValues: ReturnType<typeof digestWithSuffix>
  const hashes = ordered.map((page) => {
    let hash = digests.get(page)
    if (hash === undefined) {
      if (previous !== page.values) {
        withValues = digestWithSuffix(JSON.stringify(page.values) + '}')
        previous = page.values
      }
      hash = withValues('{"index":' + JSON.stringify(page.index) + ',"values":')
      digests.set(page, hash)
    }
    return hash
  })
  return digest(JSON.stringify(hashes))
}
type Layout = {
  keys: string[]
  paths: Map<string, string[]>
  members: Map<string, string[]>[]
}
type State = {
  pages: Directory<FieldTile>
  sums: Map<string, PartialSummary>[]
  large: number
  layout: Layout
  token: object
}

function sameCells(source: readonly number[], prior: readonly number[]) {
  if (source.length !== prior.length) return false
  for (let i = 0; i < source.length; i++) if (!Object.is(source[i], prior[i])) return false
  return true
}

function payload(values: number[]): Payload {
  let min = Infinity,
    max = -Infinity,
    sum = 0
  for (let i = 0; i < values.length; i++) {
    const x = values[i]
    if (!Number.isFinite(x)) fail('support')
    min = Math.min(min, x)
    max = Math.max(max, x)
    sum += x
  }
  if (!Number.isFinite(sum)) fail('capacity')
  return { values: Object.freeze(values), summary: { min, max, sum, count: values.length } }
}

// Store exact offsets for sparse edits. A fully changed page needs no offset list.
function difference(values: readonly number[], before?: readonly number[]) {
  if (!before) return 'all' as const
  if (values === before) return []
  let i = 0
  while (i < values.length && !Object.is(values[i], before[i])) i++
  if (i === values.length) return 'all' as const
  const changed = new Array<number>(i)
  for (let j = 0; j < i; j++) changed[j] = j
  for (++i; i < values.length; i++) if (!Object.is(values[i], before[i])) changed.push(i)
  return changed
}

function region(
  input: TileRegion | PeriodicEdit,
  spec: TileSpec,
  base: State | undefined,
  drafts: NumericDrafts,
  write: (index: Triple, cells: number[] | undefined, delta: TileChange['cells']) => void,
) {
  if (!input || typeof input !== 'object') fail('schema')
  const direct = Object.hasOwn(input, 'periodicX')
  const whole = direct && !Object.hasOwn(input, 'start') && !Object.hasOwn(input, 'size')
  const fields = whole ? ['periodicX'] : ['start', 'size', direct ? 'periodicX' : 'values']
  if (Reflect.ownKeys(input).length !== fields.length) fail('schema')
  for (const key of fields) {
    const d = Object.getOwnPropertyDescriptor(input, key)
    if (!d?.enumerable || !('value' in d)) fail('schema')
  }
  const { side, counts } = spec
  let start: Triple,
    size: Triple,
    values: Samples | undefined,
    courant = 0
  if (direct) {
    if (!base) fail('schema')
    if (spec.unit !== 'kg' && spec.unit !== 'kg/m^3') fail('unit')
    courant = (input as { periodicX: number }).periodicX
    if (!Number.isFinite(courant) || Math.abs(courant) > 1) fail('cfl')
  } else {
    values = (input as TileRegion).values
  }
  if (whole) {
    start = [0, 0, 0]
    size = tuple((i) => counts[i] * side)
  } else {
    ;({ start, size } = input as TileRegion)
    checkTree(start)
    checkTree(size)
    if (!Array.isArray(start) || !Array.isArray(size) || size.length !== 3) fail('axes')
    check(
      start,
      tuple((i) => side * counts[i]),
    )
    if (
      !axes.every(
        (i) => Number.isSafeInteger(size[i]) && size[i] > 0 && size[i] <= counts[i] * side - start[i],
      )
    )
      fail('axes')
    if (!direct && sampleCount(values!, ['values']) !== size[0] * size[1] * size[2]) fail('support')
  }
  const fraction = Math.abs(courant)
  const lo = tuple((i) => Math.floor(start[i] / side))
  const hi = tuple((i) => Math.ceil((start[i] + size[i]) / side))
  const total = side ** 3
  // Within this invocation the law, direction, extent and Courant number are
  // fixed for full pages. Both source identities (including the seam) must
  // match. Never reuse a partial window or retain a predecessor after commit.
  let last:
    | { before: readonly number[]; seam: readonly number[]; edge: number; delta: TileChange['cells'] }
    | undefined
  let reused = 0
  for (let z = lo[2]; z < hi[2]; z++)
    for (let y = lo[1]; y < hi[1]; y++)
      for (let x = lo[0]; x < hi[0]; x++) {
        const index: Triple = [x, y, z]
        const offset = tuple((i) => index[i] * side - start[i])
        const from = tuple((i) => Math.max(0, -offset[i]))
        const to = tuple((i) => Math.min(side, size[i] - offset[i]))
        const count = (to[0] - from[0]) * (to[1] - from[1]) * (to[2] - from[2])
        const before = base?.pages.get(address(index))?.values
        if (count !== total && !before && spec.missing !== 'zero') fail('missing')
        if (total > 0xffffffff || (total > 250000 && count !== total && !before)) fail('capacity')
        let seam: readonly number[] | undefined
        let edge = 0
        if (direct) {
          const right = courant < 0
          const wrap = right ? x + 1 === hi[0] : x === lo[0]
          const adjacent = right ? (wrap ? lo[0] : x + 1) : wrap ? hi[0] - 1 : x - 1
          edge = right ? (wrap ? start[0] % side : 0) : wrap ? (start[0] + size[0] - 1) % side : side - 1
          seam = base!.pages.get(address([adjacent, y, z]))?.values
          if (!before || !seam) fail('missing')
          if (count === total && last?.before === before && last.seam === seam && last.edge === edge) {
            write(index, undefined, last.delta)
            reused += total
            continue
          }
          last = undefined
        }
        // All neighbours come from the same published revision. The draft is
        // filled before sealing, and only a partial window copies the old page.
        let cells: number[] | undefined
        let offsets: number[] | undefined
        if (!before) {
          cells = drafts.acquire(total)
          if (count !== total) cells.fill(0)
        }
        for (let k = from[2]; k < to[2]; k++)
          for (let j = from[1]; j < to[1]; j++) {
            const src = offset[0] + size[0] * (offset[1] + j + size[1] * (offset[2] + k))
            const dst = side * (j + side * k)
            let left = seam?.[dst + edge]
            for (let i = from[0]; i < to[0]; i++) {
              const p = dst + i
              const current = before?.[p]
              let v: number
              if (values) v = values[src + i]
              else {
                const neighbor =
                  courant < 0 ? (i + 1 < to[0] ? before![p + 1] : seam![dst + edge]) : left!
                v = periodicCell(current!, neighbor, fraction)
                if (current! < 0 || !Number.isFinite(v)) fail('balance')
                left = current
              }
              if (before) {
                if (Object.is(current, v)) {
                  if (!cells) continue
                  // A fully changed prefix needs no list until the first gap.
                  if (!offsets) {
                    offsets = new Array<number>(p)
                    for (let h = 0; h < p; h++) offsets[h] = h
                  }
                } else {
                  if (!cells) {
                    cells = drafts.acquire(total)
                    const copy = count === total ? p : total
                    for (let h = 0; h < copy; h++) cells[h] = before[h]
                    if (copy) offsets = []
                  }
                  offsets?.push(p)
                }
              }
              cells![p] = v
            }
          }
        if (cells) write(index, cells, offsets ?? 'all')
        if (cells && before && seam && count === total)
          last = { before, seam, edge, delta: offsets ?? 'all' }
      }
  return size[0] * size[1] * size[2] - reused
}

function layoutOf(pages: Directory<FieldTile>, levels: number): Layout {
  const ordered = [...pages.values()].sort(
    (a, b) => a.index[2] - b.index[2] || a.index[1] - b.index[1] || a.index[0] - b.index[0],
  )
  const members = Array.from({ length: levels }, () => new Map<string, string[]>())
  const paths = new Map<string, string[]>()
  const keys = ordered.map(({ index }) => {
    const key = address(index)
    paths.set(
      key,
      members.map((groups, level) => {
        const group = address(tuple((i) => Math.floor(index[i] / 2 ** level)))
        let leaves = groups.get(group)
        if (!leaves) groups.set(group, (leaves = []))
        leaves.push(key)
        return group
      }),
    )
    return key
  })
  return { keys, paths, members }
}

// Rebuild one dirty group on demand in canonical leaf order. Never adjust
// floating point sums by subtraction, which would drift across revisions.
function aggregate(pages: Directory<FieldTile>, keys: readonly string[]) {
  let min = Infinity,
    max = -Infinity,
    sum = 0,
    count = 0
  for (const key of keys) {
    const v = reductions.get(pages.get(key)!)!
    min = Math.min(min, v.min)
    max = Math.max(max, v.max)
    count += v.count
    sum += v.sum
    if (!Number.isFinite(sum)) fail('capacity')
  }
  return { min, max, sum, count }
}

function invalidate(
  pages: Directory<FieldTile>,
  layout: Layout,
  changed: readonly string[],
  large: number,
  base?: State,
) {
  let writes = 0
  const sums = layout.members.map((groups, level) => {
    if (!changed.length && base) return base.sums[level]
    const full = !base || changed.length === pages.size
    const dirty = full ? undefined : new Set(changed.map((key) => layout.paths.get(key)![level]))
    const cache = new Map<string, PartialSummary>(full ? undefined : base.sums[level])
    writes += dirty?.size ?? groups.size
    // Extreme inputs still have to reject overflow before publication.
    if (large || dirty) {
      for (const key of dirty ?? groups.keys()) {
        if (large) cache.set(key, aggregate(pages, groups.get(key)!))
        else cache.delete(key)
      }
    }
    return cache
  })
  return { sums, writes }
}

function update(input: TileEdit['pages'], spec: TileSpec, levels: number, base?: State) {
  let prior: Payload | undefined
  const drafts = new NumericDrafts()
  const batch = new Map<string, FieldTile>()
  const changed: TileChange[] = []
  let inspected = 0,
    retained = 0,
    cells = 0,
    large = base?.large ?? 0
  // The factor of two leaves room for rounding even for the largest safe
  // number of additions. Recheck exact canonical sums above this threshold.
  const bound = Number.MAX_VALUE / (2 * spec.counts[0] * spec.counts[1] * spec.counts[2])
  function store(
    index: Triple,
    source: readonly number[],
    owned?: FieldTile,
    gathered?: number[],
    known?: TileChange['cells'],
  ) {
    const key = address(index)
    const old = base?.pages.get(key)
    const delta = known ?? difference(source, old?.values)
    if (delta !== 'all' && !delta.length) return
    cells += delta === 'all' ? source.length : delta.length
    changed.push(Object.freeze({ key, cells: delta === 'all' ? delta : Object.freeze(delta) }))
    let page = owned
    if (!page) {
      if (!prior || (source !== prior.values && !sameCells(source, prior.values))) {
        let data = gathered
        if (!data) {
          data = drafts.acquire(source.length)
          for (let i = 0; i < source.length; i++) data[i] = source[i]
        }
        prior = payload(data)
        retained += source.length
      } else if (gathered) drafts.discard(gathered)
      const detached = Object.freeze(tuple((i) => index[i]))
      page = Object.freeze({ index: detached, values: prior.values })
      reductions.set(page, prior.summary)
    }
    if (old && Math.abs(reductions.get(old)!.sum) >= bound) large--
    if (Math.abs(reductions.get(page)!.sum) >= bound) large++
    batch.set(key, page)
  }
  if (Array.isArray(input)) {
    const seen = new Set<string>()
    for (const page of input as readonly FieldTile[]) {
      const owned = reductions.has(page)
      if (!owned) checkTree(page)
      check(page.index, spec.counts)
      const key = address(page.index)
      if (seen.has(key)) fail('overlap')
      seen.add(key)
      if (!Array.isArray(page.values) || page.values.length !== spec.side ** 3) fail('support')
      inspected += page.values.length
      store(page.index, page.values, owned ? page : undefined)
    }
  } else {
    inspected = region(input as TileRegion | PeriodicEdit, spec, base, drafts, (index, data, delta) => {
      store(index, data ?? prior!.values, undefined, data, delta)
    })
  }
  const { pages: next, changed: keys } = (base?.pages ?? new Directory<FieldTile>()).commit(batch)
  const layout = base && next.size === base.pages.size ? base.layout : layoutOf(next, levels)
  const { sums, writes } = invalidate(next, layout, keys, large, base)
  const work = Object.freeze({
    inspected,
    allocated: drafts.allocated,
    retained,
    cells,
    summaries: writes,
    changed: Object.freeze(changed),
  })
  return { pages: next, sums, layout, work, keys, large }
}

function assemble(raw: TileSpec, initial: TileEdit['pages'], base?: State): TiledField {
  checkTree(raw)
  const spec = freeze(specSchema.parse(raw))
  const { side, cellM, origin, counts } = spec
  const width = side * cellM
  const end = tuple((i) => origin[i] + width * counts[i])
  if (
    !Number.isSafeInteger(side ** 3 * counts[0] * counts[1] * counts[2]) ||
    !axes.every(
      (i) => Number.isFinite(end[i]) && end[i] - cellM < end[i] && origin[i] + cellM > origin[i],
    )
  )
    fail('capacity')
  const levels = 1 + Math.ceil(Math.log2(Math.max(...counts)))
  return project(spec, levels, end, update(initial, spec, levels, base), base?.token)
}
function project(
  spec: TileSpec,
  levels: number,
  end: Triple,
  state: ReturnType<typeof update>,
  parent?: object,
): TiledField {
  const { side, counts, origin, unit, cellM } = spec
  const { pages, work, sums, layout, large } = state
  const width = side * cellM
  const ordered = Object.freeze(layout.keys.map((key) => pages.get(key)!))
  let reference: TiledField['reference'] | undefined
  function lookup(index: Triple) {
    check(index, counts)
    const page = pages.get(address(index))
    if (!page && spec.missing === 'unknown') fail('missing')
    return page
  }
  function sample(point: Triple) {
    return attempt(() => {
      if (!vec.safeParse(point).success || axes.some((i) => point[i] < origin[i] || point[i] > end[i]))
        fail('axes')
      const cell = tuple((i) =>
        Math.min(side * counts[i] - 1, Math.floor((point[i] - origin[i]) / cellM)),
      )
      return (
        lookup(tuple((i) => Math.floor(cell[i] / side)))?.values[
          (cell[0] % side) + side * ((cell[1] % side) + side * (cell[2] % side))
        ] ?? 0
      )
    })
  }
  const result: TiledField = {
    spec,
    get reference() {
      return (reference ??= Object.freeze({ spec, digest: content(ordered) }))
    },
    pages: ordered,
    levels,
    work,
    sample,
    summary(level, index) {
      return attempt(() => {
        if (!Number.isSafeInteger(level) || level < 0 || level >= levels) fail('axes')
        const span = 2 ** level
        check(
          index,
          tuple((i) => Math.ceil(counts[i] / span)),
        )
        const size = tuple((i) => Math.min(span, counts[i] - index[i] * span))
        const count = side ** 3 * size[0] * size[1] * size[2]
        const key = address(index)
        let a = sums[level].get(key)
        if (!a) {
          const members = layout.members[level].get(key)
          if (members) {
            a = aggregate(pages, members)
            sums[level].set(key, a)
          }
        }
        const absent = (a?.count ?? 0) < count
        if (absent && spec.missing === 'unknown') fail('missing')
        const min = a?.min ?? 0,
          max = a?.max ?? 0,
          sum = a?.sum ?? 0
        return Object.freeze({
          min: absent ? Math.min(0, min) : min,
          max: absent ? Math.max(0, max) : max,
          sum,
          count,
          mean: sum / count,
        })
      })
    },
    page(index) {
      return attempt(() => {
        const page = lookup(index)
        if (!page && side ** 3 > 250000) fail('capacity')
        return freeze({
          unit,
          cellM,
          size: tuple(() => side),
          origin: tuple((i) => origin[i] + index[i] * width),
          values: page?.values ?? Array<number>(side ** 3).fill(0),
        })
      })
    },
    edit(change) {
      return attempt(() => {
        if (!sameData(change.scope, spec.scope)) fail('authority')
        if (change.baseRevision !== spec.revision || change.at <= spec.at) fail('stale')
        if (change.unit !== unit) fail('unit')
        const moved = change.origin && !sameData(change.origin, origin)
        return assemble(
          {
            ...spec,
            origin: change.origin ?? origin,
            at: change.at,
            revision: spec.revision + 1,
            originRevision: spec.originRevision + (moved ? 1 : 0),
          },
          change.pages,
          { pages, layout, sums, token, large },
        )
      })
    },
    provider(owner, observation, channel) {
      return attempt(() => {
        if (
          !valid(observation) ||
          !observation.permittedFields.includes(channel) ||
          observation.scope !== spec.scope.id ||
          observation.generation !== spec.scope.generation
        )
          fail('authority')
        const pinned = resolveRevision(observation, channel)
        if (
          (pinned && pinned.tiles !== result) ||
          observation.at !== spec.at ||
          observation.revision !== spec.revision ||
          observation.originRevision !== spec.originRevision ||
          (!pinned && !sameData(observation.values[channel], result.reference))
        )
          fail('stale')
        const provider: Provider & { unit: TileSpec['unit'] } = {
          owner,
          unit,
          valid: () => valid(observation),
          sample(data, coordinates, tick) {
            if (!valid(observation)) fail('authority')
            if (
              tick !== spec.at ||
              (!(pinned && data === pinned.token) && data !== observation.values[channel])
            )
              fail('stale')
            if (coordinates.length !== 3) fail('axes')
            return value(sample([coordinates[0], coordinates[1], coordinates[2]]))
          },
        }
        if (pinned) registerReader(provider.sample!, observation, channel)
        return Object.freeze(provider)
      })
    },
  }
  const token = registerTiles(result, pages, state.keys, parent)
  return Object.freeze(result)
}

/** A sparse, immutable cell-mean projection. Missing tiles are unknown unless the source declares zero. */
export function tiles(spec: TileSpec, pages: TileInput): Result<TiledField> {
  return attempt(() => assemble(spec, pages), 'compile', 'field.schema')
}
