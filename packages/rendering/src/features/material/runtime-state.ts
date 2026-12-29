import type { HostContext } from '../../host/types'
import { define } from '../../ir/compose'
import { declareField, rasterFeature } from '../field/declare'
import { fields } from '../field/fields'
import { mask } from './field'
import { fail } from '../../ir/fault'
import { createRaster, type Raster } from '../field/raster'
import { processRaster, type RasterEdge } from './runtime-raster'

/** Physical chart connectivity. Include each shared face (including seam matches)
 * exactly once. Missing faces are impermeable. */
export type SurfaceMetric = Readonly<{
  areasM2: readonly number[]
  faces: readonly Readonly<{ a: number; b: number; lengthM: number; distanceM: number }>[]
}>
/** A deterministic, single-cell deposit of mass. */
export type SurfaceDeposit = Readonly<{ id: number; tick: number; cell: number; kg: number }>
/** Committed scalar density in kg/m². The ledger includes actual losses and capacity overflow. */
export type SurfaceState = Readonly<{
  tick: number
  seed: number
  amount: Raster
  metric?: SurfaceMetric
  pending: readonly SurfaceDeposit[]
  initialKg: number
  inflowKg: number
  outflowKg: number
  massKg: number
}>
/** Rates in kg/m²/s, capacity in kg/m², diffusion in m²/s and dt in seconds. */
export type SurfaceStep = Readonly<{
  tick: number
  dt: number
  diffusion: number
  capacity: number
  rain?: number | Raster
  drainage?: number | Raster
  evaporation?: number | Raster
  edge?: RasterEdge
  maxSubsteps?: number
}>
/** A JSON-compatible checkpoint. The grid uses world coordinates in metres. */
export type SurfaceSnapshot = Omit<SurfaceState, 'amount'> &
  Readonly<{
    version: 1
    grid: import('../field/raster').Grid
    density: readonly number[]
  }>

const natural = (n: number) => Number.isFinite(n) && n >= 0
const count = (n: number) => natural(n) && Number.isSafeInteger(n)
const positive = (n: number) => Number.isFinite(n) && n > 0
function requireState(ok: boolean, field: string): asserts ok {
  if (!ok)
    fail(
      'material.domain',
      ['state', field],
      'Invalid surface state or physical step',
      { field },
      'validation',
    )
}
function mass(amount: Raster, metric?: SurfaceMetric) {
  let total = 0
  for (let i = 0; i < amount.data.length; i++)
    total += amount.data[i] * (metric?.areasM2[i] ?? amount.spacing ** 2)
  return total
}
function checkBalance(state: SurfaceState) {
  const { initialKg, inflowKg, outflowKg, massKg } = state
  requireState([initialKg, inflowKg, outflowKg, massKg].every(natural), 'ledger')
  const supplied = initialKg + inflowKg
  requireState(
    Number.isFinite(supplied) && Math.abs(supplied - outflowKg - massKg) <= 1e-4 * supplied,
    'balance',
  )
  return Object.freeze(state)
}
function aligned(a: Raster, b: Raster) {
  return (
    a.columns === b.columns &&
    a.rows === b.rows &&
    a.spacing === b.spacing &&
    a.origin[0] === b.origin[0] &&
    a.origin[1] === b.origin[1] &&
    b.channels === 1
  )
}

/** Starts one state owner for a surface. Extra display views share the same committed result. */
export function createSurfaceState(
  amount: Raster,
  initial: Readonly<{
    seed?: number
    tick?: number
    metric?: SurfaceMetric
    pending?: readonly SurfaceDeposit[]
  }> = {},
): SurfaceState {
  const { seed = 0, tick = 0, metric, pending = [] } = initial
  requireState(
    count(seed) && count(tick) && amount.channels === 1 && amount.data.every(natural),
    'initial',
  )
  const cells = amount.data.length
  if (metric) {
    requireState(metric.areasM2.length === cells && metric.areasM2.every(positive), 'areas')
    for (const { a, b, lengthM, distanceM } of metric.faces)
      requireState(
        count(a) &&
          count(b) &&
          a !== b &&
          a < cells &&
          b < cells &&
          positive(lengthM) &&
          positive(distanceM),
        'faces',
      )
  }
  requireState(
    new Set(pending.map((e) => e.id)).size === pending.length &&
      pending.every(
        (e) =>
          count(e.cell) &&
          e.cell < cells &&
          count(e.tick) &&
          e.tick > tick &&
          count(e.id) &&
          natural(e.kg),
      ),
    'pending',
  )
  const initialKg = mass(amount, metric)
  const ordered = pending
    .map((e) => Object.freeze({ ...e }))
    .sort((a, b) => a.tick - b.tick || a.id - b.id)
  const geometry =
    metric &&
    Object.freeze({
      areasM2: Object.freeze([...metric.areasM2]),
      faces: Object.freeze(metric.faces.map((f) => Object.freeze({ ...f }))),
    })
  return checkBalance({
    tick,
    seed,
    amount,
    initialKg,
    massKg: initialKg,
    inflowKg: 0,
    outflowKg: 0,
    ...(geometry && { metric: geometry }),
    pending: Object.freeze(ordered),
  })
}

/** Saves only physical inputs and ledgers. No page leases, device bindings or raster parents escape. */
export function snapshotSurfaceState(state: SurfaceState): SurfaceSnapshot {
  const { amount, ...ledger } = state
  const { columns, rows, origin, spacing } = amount
  return {
    ...ledger,
    version: 1,
    grid: { columns, rows, origin: [...origin], spacing },
    density: Array.from(amount.data),
  }
}

/** Rebuilds a checkpoint, verifying its geometry, future events and mass before publication. */
export function restoreSurfaceState(snapshot: SurfaceSnapshot): SurfaceState {
  const { grid, density, initialKg, inflowKg, outflowKg } = snapshot
  requireState(snapshot.version === 1 && density.every(natural), 'snapshot')
  const restored = createSurfaceState(createRaster(grid, Float32Array.from(density), 1), snapshot)
  requireState(restored.massKg === snapshot.massKg, 'mass')
  return checkBalance({ ...restored, initialKg, inflowKg, outflowKg })
}

function rate(value: number | Raster, state: Raster) {
  if (typeof value === 'number') {
    requireState(natural(value), 'rate')
    return () => value
  }
  requireState(aligned(state, value) && value.data.every(natural), 'rate')
  return (i: number) => value.data[i]
}

function diffuse(amount: Raster, geometry: SurfaceMetric | undefined, step: SurfaceStep) {
  const { diffusion, dt, edge = 'clamp', maxSubsteps = 4096 } = step
  const scale = diffusion * dt
  requireState(natural(scale) && count(maxSubsteps) && maxSubsteps > 0, 'diffusion')
  requireState(edge === 'clamp' || (!geometry && edge === 'repeat'), 'edge')
  if (scale === 0) return amount
  if (!geometry) {
    const k = scale / amount.spacing ** 2
    const iterations = Math.max(1, Math.ceil(4 * k))
    requireState(iterations <= maxSubsteps, 'substeps')
    return processRaster(amount, [{ kind: 'diffuse', iterations, k: k / iterations }], { edge })
  }

  const { faces, areasM2 } = geometry
  const degree = new Float64Array(areasM2.length)
  for (const { a, b, lengthM, distanceM } of faces) {
    const w = (scale * lengthM) / distanceM
    degree[a] += w / areasM2[a]
    degree[b] += w / areasM2[b]
  }
  // Limiting each row sum to one preserves positivity even on uneven seam cells.
  const n = Math.ceil(degree.reduce((x, v) => Math.max(x, v), 1))
  requireState(n <= maxSubsteps, 'substeps')
  let prev = Float64Array.from(amount.data),
    next = new Float64Array(prev.length)
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < next.length; k++) next[k] = prev[k] * (1 - degree[k] / n)
    for (const { a, b, lengthM, distanceM } of faces) {
      const volume = (scale * lengthM) / distanceM / n
      next[a] += (prev[b] * volume) / areasM2[a]
      next[b] += (prev[a] * volume) / areasM2[b]
    }
    ;[prev, next] = [next, prev]
  }
  return createRaster(amount, Float32Array.from(prev))
}

/** Advances exactly one committed tick. A duplicate tick is idempotent. Sources, evaporation,
 * drainage and overflow update a mass ledger before conservative transport. */
export function advanceSurfaceState(previous: SurfaceState, step: SurfaceStep): SurfaceState {
  const { amount, metric, pending } = previous
  if (step.tick === previous.tick) return previous
  const { tick, dt, capacity, diffusion } = step
  requireState(
    count(tick) &&
      tick === previous.tick + 1 &&
      positive(dt) &&
      positive(capacity) &&
      natural(diffusion),
    'step',
  )
  const rain = rate(step.rain ?? 0, amount)
  const drainage = rate(step.drainage ?? 0, amount)
  const evaporation = rate(step.evaporation ?? 0, amount)
  let { inflowKg, outflowKg } = previous
  const deposits = new Map<number, number>()
  let used = 0
  for (const event of pending) {
    if (event.tick > tick) break
    deposits.set(event.cell, (deposits.get(event.cell) ?? 0) + event.kg)
    used++
  }
  const density = amount.data.map((v, i) => {
    const area = metric?.areasM2[i] ?? amount.spacing ** 2
    const input = rain(i) * dt * area + (deposits.get(i) ?? 0)
    const available = v + input / area
    const kept = Math.max(0, Math.min(capacity, available - (drainage(i) + evaporation(i)) * dt))
    inflowKg += input
    outflowKg += (available - kept) * area
    return kept
  })
  const next = diffuse(createRaster(amount, density), metric, step)
  requireState(
    next.data.every((n) => natural(n) && n <= capacity * (1 + 1e-6)),
    'density',
  )
  return checkBalance({
    ...previous,
    tick,
    amount: next,
    pending: used ? Object.freeze(pending.slice(used)) : pending,
    inflowKg,
    outflowKg,
    massKg: mass(next, metric),
  })
}

/** Exposes a normalised display mask without advancing time or changing physical state. */
export function surfaceStateMask(state: SurfaceState, capacity: number): Raster {
  requireState(positive(capacity), 'capacity')
  return createRaster(
    state.amount,
    state.amount.data.map((v) => Math.min(1, v / capacity)),
  )
}

/** Two-species reaction and diffusion on a planar chart. First-order conversion transfers
 * a bounded share of the reagent to the product after each paired diffusion step. */
export function reactSurface(
  reagent: Raster,
  product: Raster,
  options: Readonly<{
    rate: number
    dt: number
    diffusion: readonly [number, number]
    iterations: number
    edge?: RasterEdge
  }>,
): Readonly<{ reagent: Raster; product: Raster }> {
  const { rate, dt, diffusion, iterations, edge } = options
  requireState(
    reagent.channels === 1 &&
      aligned(reagent, product) &&
      reagent.data.every(natural) &&
      product.data.every(natural) &&
      natural(rate) &&
      positive(dt) &&
      count(iterations) &&
      iterations <= 4096 &&
      diffusion.every(natural),
    'reaction',
  )
  const converted = -Math.expm1(-rate * dt)
  const initial = mass(reagent) + mass(product)
  let a = reagent,
    b = product
  for (let i = 0; i < iterations; i++) {
    const mix = (source: Raster, d: number) =>
      diffuse(source, undefined, { tick: i, capacity: 1, dt, diffusion: d, edge })
    const first = mix(a, diffusion[0]).data,
      second = mix(b, diffusion[1]).data
    a = createRaster(
      a,
      first.map((v) => v * (1 - converted)),
    )
    b = createRaster(
      b,
      second.map((v, k) => v + first[k] * converted),
    )
    requireState(
      a.data.every(natural) &&
        b.data.every(natural) &&
        Math.abs(mass(a) + mass(b) - initial) <= initial * 1e-4,
      'reaction balance',
    )
  }
  return { reagent: a, product: b }
}

/** Propagates nonzero crack IDs only into damaged neighbours, retaining prior joints.
 * Competing fronts at the same iteration resolve to the smallest ID. */
export function propagateSurfaceDamage(
  seeds: Raster,
  damage: Raster,
  options: Readonly<{
    iterations: number
    threshold: number
    edge?: RasterEdge
  }>,
): Raster {
  const { iterations, threshold, edge = 'clamp' } = options
  requireState(
    seeds.channels === 1 &&
      aligned(seeds, damage) &&
      seeds.data.every(count) &&
      damage.data.every(natural) &&
      natural(threshold) &&
      count(iterations) &&
      iterations <= 4096,
    'damage',
  )
  const { columns, rows } = seeds
  let current = seeds
  const at = (n: number, length: number) =>
    edge === 'repeat' ? (n + length) % length : Math.min(length - 1, Math.max(0, n))
  for (let i = 0; i < iterations; i++) {
    let changed = false
    const next = current.data.map((v, k) => {
      if (v || damage.data[k] < threshold) return v
      const x = k % columns,
        y = Math.floor(k / columns)
      const value = (i: number, j: number) =>
        current.data[at(j, rows) * columns + at(i, columns)] || Infinity
      const id = Math.min(value(x - 1, y), value(x + 1, y), value(x, y - 1), value(x, y + 1))
      if (!Number.isFinite(id)) return 0
      changed = true
      return id
    })
    if (!changed) break
    current = createRaster(current, next)
  }
  return current
}

/** Connects a committed state to the existing raster host and material slots. Include
 * document in render.define, merge rasters into fieldHost, and feed mask to surface.wet
 * or a layer share. Reading the same committed state twice reuses the display raster. */
export function surfaceStateField(
  id: string,
  options: Readonly<{
    read: (context: HostContext) => SurfaceState
    capacity: number
    size: readonly [number, number]
  }>,
) {
  const { capacity, size, read } = options
  requireState(positive(capacity) && size.every((n) => count(n) && n >= 2), 'field')
  const map = id + '.density'
  const display = new WeakMap<SurfaceState, Raster>()
  const rasters = {
    [map]: (context: HostContext) => {
      const current = read(context)
      const cached = display.get(current)
      if (cached) return cached
      requireState(current.amount.columns <= size[0] && current.amount.rows <= size[1], 'extent')
      const made = surfaceStateMask(current, capacity)
      display.set(current, made)
      return made
    },
  }
  const document = define(
    id + '.state',
    rasterFeature(map, { size }),
    declareField(id, fields.raster(map), {
      space: 'world',
      slot: true,
      unit: 'normalized',
      range: [0, 1],
    }),
  )
  return { document, rasters, mask: mask.slot(id) }
}
