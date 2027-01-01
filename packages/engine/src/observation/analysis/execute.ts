import { partition } from './partition.js'
import { digest, snapshot } from '../../cinematic/data.js'
import { asIssue, ok, err, type Result } from '../../result.js'
import { match } from '../match.js'
import * as math from '../math/index.js'
import { pairs, readExtent, volume, type Window } from './windows.js'
import { reject, type Lease, type Source, type Region, type XY } from './source.js'
import { formulas, regionSchema, type Node, type Plan } from './profile.js'
import type { Tails, Pair } from './tails.js'

export type Feature = {
  state: 'ok' | 'undefined' | 'need' | 'partial'
  reason?: string
  value?: number
  unit: string
  role: string
  n: number
  mass?: number
  missing?: number
  excluded?: number
  counts?: number[]
  means?: number[]
  cutM?: number[]
  distribution?: number[]
  details?: unknown
  region: Region
  scale?: XY
}
export type Descriptor = {
  schema: 'spatial-descriptor'
  version: 1
  profile: string
  input: string
  context: Record<string, Pick<Source, 'context' | 'channel' | 'stamp'>>
  features: Record<string, Feature>
  provenance: { backend: 'cpu'; precision: 'f64'; version: 1 }
}
export type Bindings = Readonly<Record<string, Source | Region>>
export type Trace = {
  reads: number
  cells: number
  pairs: number
  transforms: number
  bytes: number
  hits: number
  nodes: string[]
}
export type Options = {
  /** Limit numeric buffers held by this evaluation. Host objects and the input owner's storage are separate. */
  budget?: number
  tile?: XY
  signal?: { readonly aborted: boolean }
  cache?: Cache
  partial?: boolean
  trace?: (info: Trace) => void
  share?: boolean
}
type Cache = { get: (key: string) => Feature | undefined; put: (key: string, f: Feature) => void }
export function cache(limit = 256): Cache {
  if (!Number.isSafeInteger(limit) || limit <= 0) reject('budget')
  const entries = new Map<string, Feature>()
  return {
    get(key) {
      return entries.get(key)
    },
    put(key, f) {
      entries.delete(key)
      entries.set(key, snapshot(f))
      if (entries.size > limit) entries.delete(entries.keys().next().value!)
    },
  }
}
function ranked(rows: Pair[], fraction: number): Tails | null {
  const sorted = rows.slice().sort((a, b) => a.h - b.h)
  const target = rows.reduce((t, r) => t + r.weight, 0) * fraction
  function sweep(d: number) {
    let n = 0,
      m = 0,
      total = 0,
      h = NaN
    for (let i = d === 1 ? 0 : rows.length - 1; i >= 0 && i < rows.length; i += d) {
      const r = sorted[i]
      if (m >= target && r.h !== h) break
      n++
      m += r.weight
      total += r.v * r.weight
      h = r.h
    }
    return { n, h, mean: total / m }
  }
  const a = sweep(1),
    b = sweep(-1)
  return a.h < b.h
    ? { lo: a.h, hi: b.h, lowN: a.n, highN: b.n, low: a.mean, high: b.mean, delta: b.mean - a.mean }
    : null
}

type Selection = { slots: string[]; region: Region; offset: XY; outsideRegion?: boolean }
function intersect(a: Region, b: Region): Region {
  const x = Math.max(a[0][0], b[0][0]),
    y = Math.max(a[0][1], b[0][1])
  return [
    [x, y],
    [Math.max(x, Math.min(a[1][0], b[1][0])), Math.max(y, Math.min(a[1][1], b[1][1]))],
  ]
}
/** Trim only centers whose stencil would cross a forbidden ROI boundary. The
 * provider has already resolved real grid edges in any borrowed halo. */
function centers(block: Window): Region {
  const { owned, read, grid } = block
  function extent(d: number) {
    const start = owned[0][d] - read[0][d],
      end = owned[1][d] - read[0][d]
    const full = owned[1][d] - owned[0][d] === grid.shape[d]
    const allowed = (edge: boolean) =>
      grid.boundary === 'repeat' ? full : grid.boundary === 'clamp' && edge
    const lo = start + Number(start === 0 && !allowed(owned[0][d] === 0))
    const hi = end - Number(owned[1][d] === read[1][d] && !allowed(owned[1][d] === grid.shape[d]))
    return [lo, Math.max(lo, hi)]
  }
  const [x, u] = extent(0),
    [y, v] = extent(1)
  return [
    [x, y],
    [u, v],
  ]
}

/** Count missing outputs, not halo cells. Unused corners never affect a central difference. */
function differential(
  block: Window,
  g: math.Grid,
  base: Pick<Feature, 'role' | 'unit' | 'region'>,
  slope: boolean,
  partial: boolean,
  axisUnit: string,
): Feature {
  const region = centers(block)
  const [[x, y], [u, v]] = region
  const {
    validity,
    grid: { boundary },
  } = block
  let missing = 0,
    pending = false,
    n = 0,
    mass = 0
  for (let j = y; j < v; j++)
    for (let i = x; i < u; i++) {
      const k = j * g.width + i
      const a = validity[k],
        b = validity[math.indexAt(g, i - 1, j, boundary)],
        c = validity[math.indexAt(g, i + 1, j, boundary)],
        d = validity[math.indexAt(g, i, j - 1, boundary)],
        e = validity[math.indexAt(g, i, j + 1, boundary)]
      if (!a || !b || !c || !d || !e) continue
      const status = Math.max(a, b, c, d, e)
      if (status > 1) {
        missing++
        pending ||= status === 3
      } else {
        n++
        mass += math.weightAt(g, k)
      }
    }
  const info = {
    ...base,
    unit: slope ? base.unit + '/' + axisUnit : 'normalized',
    n,
    mass,
    missing,
    excluded: volume(block.owned) - missing - n,
  }
  if (pending || (missing && !partial))
    return { ...info, state: 'need', reason: pending ? 'pending' : 'unknown' }
  if (!n) return { ...info, state: 'undefined', reason: 'neighbors' }
  const status = missing ? { state: 'partial' as const, reason: 'unknown' } : { state: 'ok' as const }
  if (slope) {
    const m = math.moments(math.gradient(g, boundary).magnitude, region)
    return { ...info, ...status, value: m.mean! }
  }
  const tensor = math.structureTensor(g, boundary, region)
  return tensor?.anisotropy == null
    ? { ...info, state: 'undefined', reason: 'constant' }
    : { ...info, ...status, value: tensor.anisotropy, details: tensor }
}

/** All active slots are pinned together. No caller-provided state is persisted by the plan. */
export async function execute(
  plan: Plan,
  bindings: Bindings,
  options: Options = {},
): Promise<Result<Descriptor>> {
  const leases = new Map<string, Lease>()
  const sources = new Map<string, Source>()
  const stats: Trace = { reads: 0, cells: 0, pairs: 0, transforms: 0, bytes: 0, hits: 0, nodes: [] }
  const { budget = Number.MAX_SAFE_INTEGER, signal, cache, partial = false, share = true } = options
  function check() {
    if (signal?.aborted) reject('cancelled')
    for (const lease of leases.values()) lease.check()
  }
  try {
    const linked = formulas(plan)
    if (!Number.isSafeInteger(budget) || budget <= 0) reject('budget')
    const { profile: p } = plan.document
    const context: Descriptor['context'] = {},
      selected = new Map<string, Selection>(),
      boxes = new Map<string, Region>()
    for (const name of plan.required) {
      if (!Object.hasOwn(bindings, name)) reject('missing', name)
      const b = bindings[name],
        spec = p.inputs[name]
      if ('dimensions' in spec) {
        boxes.set(name, regionSchema.parse(b))
        continue
      }
      if (
        !('pin' in b) ||
        !match(
          { requires: [spec.quantity], conditions: { unit: spec.unit } },
          { provides: [b.channel.quantity], conditions: { unit: b.channel.unit } },
        ).ok
      )
        reject('incompatible', name)
      const { context: c, channel, stamp } = b
      context[name] = { context: c, channel, stamp }
      sources.set(name, b)
      selected.set(name, {
        slots: [name],
        offset: [0, 0],
        region: [
          [0, 0],
          [c.shape[0], c.shape[1]],
        ],
      })
    }
    const jobs = new Map<string, { s: Selection; n: Node }>()
    for (const n of plan.nodes) {
      const first = selected.get(n.from[0])!
      if (n.use === 'select@1') {
        const region = 'input' in n.region ? boxes.get(n.region.input)! : n.region
        selected.set(n.id, { ...first, region: intersect(first.region, region) })
      } else if (n.use === 'pair@1') {
        const b = selected.get(n.from[1])!
        const aSlot = first.slots[0],
          bSlot = b.slots[0]
        if (
          digest(context[aSlot].context) !== digest(context[bSlot].context) ||
          sources.get(aSlot)!.weighted !== sources.get(bSlot)!.weighted
        )
          reject('incompatible', n.id)
        selected.set(n.id, {
          region: intersect(first.region, b.region),
          slots: [aSlot, bSlot],
          offset: n.offset,
          outsideRegion: n.outsideRegion ?? false,
        })
      } else jobs.set(n.id, { s: first, n })
    }
    check()
    for (const [k, s] of sources) leases.set(k, s.pin())
    await Promise.resolve()
    check()
    const features: Record<string, Feature> = {},
      blocks = new Map<string, Window>(),
      pending = new Map<string, Feature>()
    const spectra = new Map<string, ReturnType<typeof math.spectrum>>()
    const joined = new Map<string, ReturnType<typeof pairs>>()
    // Charge shared allocations until publication. Scratch is reused by the next output.
    let retained = 0,
      scratch = 0
    function reserve(bytes: number, id: string, keep = false) {
      if (!Number.isSafeInteger(bytes) || retained + scratch + bytes > budget) reject('budget', id)
      if (keep) retained += bytes
      else scratch += bytes
    }
    function read(slot: string, r: Region, halo = 0): Window {
      const key = digest([slot, r, halo])
      const hit = blocks.get(key)
      if (hit && share) return hit
      const src = sources.get(slot)!
      const n = volume(readExtent(src.context, r, halo))
      if (n > 0x7fffffff) reject('budget', slot)
      const bytes = n * ((src.channel.precision === 'f32' ? 4 : 8) + 1 + (src.weighted ? 8 : 0))
      reserve(bytes, slot, share)
      stats.bytes += bytes
      const block = leases.get(slot)!.read(r, halo)
      stats.reads++
      stats.cells += n
      if (share) blocks.set(key, block)
      return block
    }
    function reduce(n: Node, s: Selection): Feature {
      const [a, b] = s.slots,
        c = context[a].context,
        region = s.region
      const [lo, hi] = region,
        width = hi[0] - lo[0],
        height = hi[1] - lo[1]
      const channel = context[b ?? a].channel
      const base = {
        unit: n.use === 'lineSupport@1' ? 'normalized' : channel.unit,
        role: channel.role,
        region,
        n: 0,
      }
      if (!width || !height) return { ...base, state: 'undefined', reason: 'empty' }
      const measure = c.measure === 'area' ? c.step[0] * c.step[1] : 1
      const copies = cache ? 3 : 2
      if (n.use === 'histogram@1') reserve(copies * 8 * (2 * n.edges.length - 1), n.id, true)
      if (options.tile && (n.use === 'moments@1' || n.use === 'histogram@1'))
        return partition(
          leases.get(a)!,
          base,
          options.tile,
          n.use === 'histogram@1' ? n.edges : undefined,
          measure,
          partial,
          budget - retained,
          stats,
          check,
        )
      const id = digest(s)
      const clipped = width !== c.shape[0] || height !== c.shape[1]
      if (b) {
        const u = context[a].stamp,
          v = context[b].stamp
        if (
          u.owner !== v.owner ||
          u.scope !== v.scope ||
          u.generation !== v.generation ||
          u.originRevision !== v.originRevision ||
          u.clock !== v.clock ||
          u.at !== v.at ||
          u.commit !== v.commit ||
          (u.commit === 'static' && (u.revision !== v.revision || u.clock !== 'static'))
        )
          return { ...base, state: 'need', reason: 'sync' }
        if (n.use === 'tails@1' || n.use === 'operation@1') reserve(width * height * 96, n.id)
        let q = joined.get(id)
        if (!q || !share) {
          const halo = clipped && s.outsideRegion ? Math.max(...s.offset.map(Math.abs)) : 0
          reserve(width * height * 4 * 8, n.id, share)
          q = pairs(read(a, region), read(b, region, halo), s.offset, {
            region,
            outsideRegion: s.outsideRegion,
            measure,
          })
          stats.pairs += q.count
          if (share) joined.set(id, q)
        }
        const mass = q.weights.reduce((a, b) => a + b, 0)
        const missing = q.pending + q.unknown
        const info = { ...base, n: q.count, mass, missing, excluded: q.excluded }
        if (q.pending || (missing && !partial))
          return { ...info, state: 'need', reason: q.pending ? 'pending' : 'unknown' }
        if (!q.count) return { ...info, state: 'undefined', reason: 'empty' }
        const status = missing
          ? { state: 'partial' as const, reason: 'unknown' }
          : { state: 'ok' as const }
        if (n.use === 'correlation@1') {
          const p = { width: q.count, height: 1, weight: q.weights }
          const m = math.pairs({ ...p, values: q.left }, { ...p, values: q.right })
          if (m.correlation === null) return { ...info, state: 'undefined', reason: 'constant' }
          return {
            ...info,
            ...status,
            unit: 'normalized',
            value: m.correlation,
            details: { covariance: m.covariance },
          }
        }
        const rows = Array.from(q.left, (h, i) => ({ h, v: q.right[i], weight: q.weights[i] }))
        if (n.use === 'operation@1') {
          const value = linked.get(n.id)!(rows)
          if (value === null) return { ...info, state: 'undefined', reason: 'empty' }
          if (typeof value !== 'number' || !Number.isFinite(value)) reject('scalar', n.id)
          return { ...info, ...status, value }
        }
        if (n.use !== 'tails@1') reject('type', n.id)
        const [num, den] = n.fraction
        if (n.rank === 'count') {
          if (q.weights.some((w) => w !== q.weights[0])) reject('incompatible', 'weight')
          if (num * q.count < den) return { ...info, state: 'undefined', reason: 'tooFew' }
        }
        const t = n.rank === 'mass' ? ranked(rows, num / den) : (linked.get(n.id)!(rows) as Tails | null)
        if (!t) return { ...info, state: 'undefined', reason: 'tiedCuts' }
        return {
          ...info,
          ...status,
          value: t.delta,
          counts: [t.lowN, t.highN],
          cutM: [t.lo, t.hi],
          means: [t.low, t.high],
        }
      }
      const derivative = n.use === 'gradient@1' || n.use === 'orientation@1'
      const halo = derivative && clipped && n.outsideRegion ? 1 : 0
      const extent = readExtent(c, region, halo)
      const length = volume(extent)
      // The decoded mask and default mass plane coexist with the source window.
      reserve(length * (sources.get(a)!.weighted ? 1 : 9), n.id)
      if (derivative) reserve(length * 4 * 9, n.id) // x, y, magnitude and Laplacian with masks
      if (n.use === 'spectrum@1') {
        // Bound the radial arrays using the largest supported physical frequency.
        const span = Math.max(width * c.step[0], height * c.step[1])
        const radius = Math.hypot(0.5 / c.step[0], 0.5 / c.step[1]) * span
        const octaves = 1 + Math.floor(Math.log2(Math.max(1, radius)))
        if (!share || !spectra.has(id)) {
          // Complex coefficients, power, tied peaks, radial summaries and radix-2 line plans.
          reserve(length * (16 + 8 + 16) + (8 * octaves + 6) * 8, n.id, share)
          reserve(28 * (width === height ? width : width + height), n.id)
        }
        // Numeric output remains live while publishing its detached descriptor.
        reserve((n.output === 'power' ? length : 4 * octaves) * 8 * copies, n.id, true)
      }
      if (n.use === 'components@1') {
        reserve(length * 9, n.id) // binary plane, queue and labels
        reserve(length * 2 * 8 * copies, n.id, true) // sizes and IDs, including publication
      }
      if (n.use === 'network@1') {
        // At most four undirected links per sample on the 8-neighborhood.
        reserve(length * (9 + 1 + 8 * 8), n.id)
        reserve(length * (2 + 4 * 3) * 8 * copies, n.id, true)
      }
      const block = read(a, region, halo)
      const { values, validity, weights } = block
      const g: math.Grid = {
        values,
        width: extent[1][0] - extent[0][0],
        height: extent[1][1] - extent[0][1],
        spacing: c.step,
        mask: Uint8Array.from(validity, (x) => Number(x === 1)),
        weight: weights ?? new Float64Array(values.length).fill(measure),
      }
      if (derivative) return differential(block, g, base, n.use === 'gradient@1', partial, c.axisUnit)
      let missing = 0,
        count = 0,
        mass = 0
      for (let i = 0; i < values.length; i++) {
        if (validity[i] > 1) missing++
        if (validity[i] === 1) {
          count++
          mass += weights?.[i] ?? measure
        }
      }
      const info = { ...base, n: count, missing, mass, excluded: values.length - count - missing }
      if (missing && (!partial || validity.includes(3)))
        return { ...info, state: 'need', reason: validity.includes(3) ? 'pending' : 'unknown' }
      if (!count) return { ...info, state: 'undefined', reason: 'empty' }
      const success = missing
        ? { ...info, state: 'partial' as const, reason: 'unknown' }
        : { ...info, state: 'ok' as const }
      const edge = c.boundary
      switch (n.use) {
        case 'lineSupport@1': {
          const lines = math.lineSupport(g, n.axis)
          return { ...info, ...lines }
        }
        case 'moments@1': {
          const { mean, variance, standardDeviation, skewness, kurtosis } = math.moments(g)
          return {
            ...success,
            value: mean!,
            details: { variance, standardDeviation, skewness, kurtosis },
          }
        }
        case 'network@1': {
          if (edge === 'repeat') return { ...info, state: 'need', reason: 'nonperiodicGraph' }
          const { branches, edges, vertices, degrees, cycles, length } = math.network(g, n.threshold)
          return {
            ...success,
            unit: 'count',
            value: branches,
            details: { edges, vertices, degrees, cycles, length },
          }
        }
        case 'seam@1': {
          const seam = math.seam(g)
          return seam.x.boundary === null || seam.y.boundary === null
            ? { ...info, state: 'undefined', reason: 'neighbors' }
            : { ...success, value: Math.max(seam.x.boundary, seam.y.boundary), details: seam }
        }
        case 'histogram@1': {
          const { mass, edges, below, above } = math.histogram(g, n.edges)
          return { ...success, distribution: mass, details: { edges, below, above } }
        }
        case 'components@1': {
          const { count, sizes, ids } = math.components(g, n.threshold, {
            connectivity: n.connectivity,
            repeat: edge === 'repeat',
          })
          return { ...success, value: count, unit: 'count', details: { sizes, ids } }
        }
        case 'spectrum@1': {
          if (weights?.some((w) => w !== weights[0]))
            return { ...info, state: 'need', reason: 'uniformWeight' }
          if (
            count !== width * height ||
            !Number.isInteger(Math.log2(width)) ||
            !Number.isInteger(Math.log2(height))
          )
            return { ...info, state: 'need', reason: 'completeDyadicWindow' }
          let f = spectra.get(id)
          if (!f || !share) {
            f = math.spectrum(g)
            stats.transforms++
            if (share) spectra.set(id, f)
          }
          return {
            ...success,
            unit: base.unit + '^2',
            value: f.variance,
            distribution: Array.from(f[n.output]),
            details: { nyquist: f.nyquist },
          }
        }
        default:
          return reject('type', n.id)
      }
    }
    for (const output of plan.features) {
      scratch = 0
      const { n, s } = jobs.get(p.outputs[output])!
      const key = digest([1, n, s, s.slots.map((k) => context[k]), partial])
      const hit = (share && pending.get(key)) || cache?.get(key)
      if (hit) {
        // Reusing a cached buffer still creates a new detached copy at publication.
        if (hit.distribution) reserve(hit.distribution.length * 8, n.id, true)
        if (n.use === 'histogram@1') reserve(n.edges.length * 8, n.id, true)
        if (n.use === 'components@1') reserve(hit.n * 2 * 8, n.id, true)
        if (n.use === 'network@1') reserve(hit.n * (2 + 4 * 3) * 8, n.id, true)
        stats.hits++
        features[output] = hit
        continue
      }
      stats.nodes.push(n.id)
      const value: Feature = { ...reduce(n, s), scale: sources.get(s.slots[0])!.context.step }
      features[output] = value
      pending.set(key, value)
    }
    const result = snapshot<Descriptor>({
      schema: 'spatial-descriptor',
      version: 1,
      input: digest(context),
      profile: plan.profileKey,
      context,
      features,
      provenance: { backend: 'cpu', precision: 'f64', version: 1 },
    })
    options.trace?.(snapshot(stats))
    check()
    if (cache) for (const [key, value] of pending) if (value.state === 'ok') cache.put(key, value)
    return ok(result)
  } catch (e) {
    return err(asIssue(e, 'runtime', 'analysis.failed'))
  } finally {
    for (const l of Array.from(leases.values()).reverse()) l.release()
  }
}
