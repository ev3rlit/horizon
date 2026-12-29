import { z } from 'zod'
import { fail } from '../../ir/fault'
import { createRaster } from '../field/raster'
import { whole, type Surface } from './node'
import { imageMaskField } from './image-mask'
import { materialPixelCount, maskPoint, maskRatio, saturateMask } from './image-channel'
import { paintMaterialMask } from './painting'
import { surface } from './surface'
import { opticalSurface, type OpticalLayer } from './runtime-optics'
import {
  advanceSurfaceState,
  createSurfaceState,
  propagateSurfaceDamage,
  surfaceStateMask,
  type SurfaceState,
} from './runtime-state'

const tick = z.int().positive()
const weather = z.strictObject({
  rain: z.number().nonnegative(),
  temperatureC: z.number().min(-273.15).max(5000),
  humidity: maskRatio,
  wind: z.number().nonnegative(),
  snow: z.number().nonnegative(),
})
export const materialEnvironmentEventSchema = z.discriminatedUnion('kind', [
  weather.partial().extend({ tick, kind: z.literal('weather') }),
  z.strictObject({
    tick,
    kind: z.enum(['impact', 'footprint', 'heat', 'deposit']),
    at: maskPoint,
    radius: z.number().positive().max(2),
    amount: maskRatio,
  }),
  z.strictObject({
    tick,
    kind: z.literal('gas'),
    attribute: z.enum(['wetness', 'damage', 'heat', 'dirt', 'health']),
    value: maskRatio,
  }),
])
export type MaterialEnvironmentEvent = Readonly<
  | ({ tick: number; kind: 'weather' } & Partial<z.output<typeof weather>>)
  | {
      tick: number
      kind: 'impact' | 'footprint' | 'heat' | 'deposit'
      at: readonly [number, number]
      radius: number
      amount: number
    }
  | {
      tick: number
      kind: 'gas'
      attribute: 'wetness' | 'damage' | 'heat' | 'dirt' | 'health'
      value: number
    }
>
export type MaterialClimate = Readonly<{
  width: number
  height: number
  spacingM?: number
  seed?: number
  capacity?: number
  dt?: number
  diffusion?: number
}>
type Masks = {
  wetness: Float32Array
  damage: Float32Array
  heat: Float32Array
  dirt: Float32Array
  rust: Float32Array
  snow: Float32Array
  erosion: Float32Array
  cracks: Float32Array
}
export type MaterialEnvironment = Readonly<
  Masks & {
    tick: number
    water: SurfaceState
    inputs: Readonly<Record<string, number>>
    weather: Readonly<z.output<typeof weather>>
  }
>

/** One deterministic event log drives both host inputs and frame masks. Same-tick
 * commands run in source order before transport. Weather persists until changed.
 * Water uses the physical surface ledger. Snow, rust, erosion and heat are normalized
 * coverage models and are not added to the liquid ledger. */
export function replayMaterialEnvironment(
  config: MaterialClimate,
  events: readonly MaterialEnvironmentEvent[],
  untilTick: number,
): MaterialEnvironment {
  const {
    width,
    height,
    spacingM = 0.01,
    seed = 0,
    capacity = 1,
    dt = 1,
    diffusion = spacingM ** 2 * 0.12,
  } = config
  whole(untilTick, 'untilTick', 0, 1e6)
  if (!(
    dt > 0 &&
    Number.isFinite(dt) &&
    capacity > 0 &&
    Number.isFinite(capacity) &&
    diffusion >= 0 &&
    Number.isFinite(diffusion)
  ))
    fail(
      'material.environment',
      ['step'],
      'Supply positive time and capacity, and nonnegative diffusion',
    )
  const count = materialPixelCount(width, height)
  const grid = { columns: width, rows: height, spacing: spacingM, origin: [0, 0] as const }
  let water = createSurfaceState(createRaster(grid), { seed })
  let climate = { rain: 0, temperatureC: 20, humidity: 0.5, wind: 0, snow: 0 }
  const blank = () => new Float32Array(count)
  const layers: Masks = {
    wetness: blank(),
    damage: blank(),
    heat: blank(),
    dirt: blank(),
    rust: blank(),
    snow: blank(),
    erosion: blank(),
    cracks: blank(),
  }
  const inputs: Record<string, number> = {}
  const log = events.map((e) => materialEnvironmentEventSchema.parse(e)).sort((a, b) => a.tick - b.tick)
  let cursor = 0
  for (let time = 1; time <= untilTick; time++) {
    const deposits = blank()
    while (cursor < log.length && log[cursor].tick === time) {
      const event = log[cursor++]
      if (event.kind === 'weather') {
        const { tick, kind, ...next } = event
        climate = weather.parse({ ...climate, ...next })
      } else if (event.kind === 'gas') {
        inputs['gas.' + event.attribute] = event.value
        if (event.attribute === 'wetness') deposits.fill((event.value * capacity) / dt)
        else if (event.attribute === 'health')
          layers.damage = layers.damage.map((v) => Math.max(v, 1 - event.value))
        else layers[event.attribute].fill(event.value)
      } else {
        const mask = paintMaterialMask(width, height, [
          { points: [event.at], radius: event.radius, value: event.amount },
        ])
        for (let i = 0; i < count; i++) {
          const v = mask[i]
          if (!v) continue
          if (event.kind === 'impact') {
            layers.damage[i] = saturateMask(layers.damage[i] + v)
            if (v >= 0.9 * event.amount) layers.cracks[i] = 1
          } else if (event.kind === 'heat') layers.heat[i] = saturateMask(layers.heat[i] + v)
          else if (event.kind === 'deposit') deposits[i] += (v * capacity) / dt
          else {
            layers.snow[i] *= 1 - v
            layers.dirt[i] = saturateMask(layers.dirt[i] + v)
          }
        }
      }
    }
    const { temperatureC, rain, snow, humidity, wind } = climate
    const loss = blank()
    for (let i = 0; i < count; i++) {
      const temperature = temperatureC + 80 * layers.heat[i]
      const frozen = temperature <= 0
      const snowMass = layers.snow[i] * capacity + dt * (snow + (frozen ? rain : 0))
      const melt = Math.min(snowMass, Math.max(temperature, 0) * 0.001 * dt)
      layers.snow[i] = saturateMask((snowMass - melt) / capacity)
      deposits[i] += (frozen ? 0 : rain) + melt / dt
      loss[i] = Math.max(0, temperature) * 0.00025 * (1 - humidity) * (1 + wind * 0.1)
      layers.heat[i] *= Math.exp(-0.15 * dt)
    }
    water = advanceSurfaceState(water, {
      tick: time,
      dt,
      diffusion,
      capacity,
      rain: createRaster(grid, deposits),
      evaporation: createRaster(grid, loss),
    })
    layers.wetness = surfaceStateMask(water, capacity).data
    for (let i = 0; i < count; i++) {
      const wet = layers.wetness[i]
      const removed = layers.dirt[i] * -Math.expm1(-dt * wet * 0.08)
      layers.dirt[i] -= removed
      layers.erosion[i] = saturateMask(layers.erosion[i] + removed + dt * rain * wet * 0.002)
      layers.rust[i] = saturateMask(
        layers.rust[i] + dt * 0.015 * wet * (0.2 + 0.8 * layers.damage[i]) * (1 - layers.rust[i]),
      )
    }
    if (layers.cracks.some((v) => v > 0))
      layers.cracks = propagateSurfaceDamage(
        createRaster(grid, layers.cracks),
        createRaster(grid, layers.damage),
        { iterations: 1, threshold: 0.25 },
      ).data
  }
  for (const [name, value] of Object.entries(climate)) inputs['weather.' + name] = value
  return { ...layers, tick: untilTick, weather: climate, water, inputs }
}

/** Atomic contact transfer at a committed tick. The two immutable results have equal
 * and opposite ledger deltas, even for cells with different physical areas. */
export function transferSurfaceMass(
  from: SurfaceState,
  to: SurfaceState,
  request: Readonly<{ fromCell: number; toCell: number; kg: number; capacity: number }>,
) {
  if (from === to || from.tick !== to.tick)
    fail('material.environment', ['transfer'], 'Transfer between different surfaces at a common tick')
  const { fromCell, toCell, kg, capacity } = request
  whole(fromCell, 'fromCell', 0, from.amount.data.length - 1)
  whole(toCell, 'toCell', 0, to.amount.data.length - 1)
  if (!(kg >= 0 && Number.isFinite(kg) && capacity > 0 && Number.isFinite(capacity)))
    fail('material.environment', ['transfer'], 'Invalid mass or capacity')
  const area = (state: SurfaceState, cell: number) =>
    state.metric?.areasM2[cell] ?? state.amount.spacing ** 2
  const movedKg = Math.min(
    kg,
    from.amount.data[fromCell] * area(from, fromCell),
    Math.max(0, capacity - to.amount.data[toCell]) * area(to, toCell),
  )
  const shift = (state: SurfaceState, index: number, delta: number) => {
    const values = state.amount.data.slice()
    values[index] = Math.max(0, values[index] + delta / area(state, index))
    const next = createSurfaceState(createRaster(state.amount, values), state)
    const actualDelta = next.massKg - state.massKg
    return Object.freeze({
      ...next,
      initialKg: state.initialKg,
      inflowKg: state.inflowKg + Math.max(0, actualDelta),
      outflowKg: state.outflowKg + Math.max(0, -actualDelta),
    })
  }
  return { from: shift(from, fromCell, -movedKg), to: shift(to, toCell, movedKg), movedKg }
}

/** Use the same wetness field in direct, baked and layered optical materials. */
export function environmentMaterial(
  base: Surface,
  state: MaterialEnvironment,
  layers: readonly OpticalLayer[] = [],
) {
  const { columns, rows } = state.water.amount
  return opticalSurface(
    surface.wet(base, imageMaskField(columns, rows, state.wetness, { mapping: 'uv' })),
    layers,
  )
}

/** Closed sediment transport on aligned charts. Bed and suspended material use kg/m².
 * A wet cell can carry carryingRatio kg of solids per kg of water. Above capacity it
 * settles. Below capacity a soluble fraction of the bed enters suspension. Only the
 * suspended phase diffuses. The water chart is a read-only forcing term. */
export function advanceMaterialSediment(
  bed: SurfaceState,
  suspended: SurfaceState,
  water: SurfaceState,
  options: Readonly<{
    dt: number
    erosionRate: number
    depositionRate: number
    carryingRatio: number
    diffusion: number
  }>,
) {
  const { dt, erosionRate, depositionRate, carryingRatio, diffusion } = options
  const grid = bed.amount
  const aligned = (s: SurfaceState) =>
    s.amount.rows === grid.rows &&
    s.amount.columns === grid.columns &&
    s.amount.spacing === grid.spacing &&
    s.amount.origin[0] === grid.origin[0] &&
    s.amount.origin[1] === grid.origin[1]
  if (
    bed === suspended ||
    bed.tick !== suspended.tick ||
    !aligned(suspended) ||
    !aligned(water) ||
    bed.pending.length ||
    suspended.pending.length ||
    ![erosionRate, depositionRate, carryingRatio, diffusion].every(
      (v) => Number.isFinite(v) && v >= 0,
    ) ||
    !(dt > 0 && Number.isFinite(dt))
  )
    fail(
      'material.environment',
      ['sediment'],
      'Use aligned closed charts with a common tick and nonnegative rates',
    )
  const erode = -Math.expm1(-dt * erosionRate),
    settle = -Math.expm1(-dt * depositionRate)
  const loss = new Float32Array(grid.data.length),
    gain = new Float32Array(grid.data.length)
  for (let i = 0; i < loss.length; i++) {
    const area = bed.metric?.areasM2[i] ?? grid.spacing ** 2
    if (area !== (suspended.metric?.areasM2[i] ?? grid.spacing ** 2))
      fail(
        'material.environment',
        ['sediment', 'metric'],
        'The two sediment phases need the same cell areas',
      )
    const deficit = water.amount.data[i] * carryingRatio - suspended.amount.data[i]
    if (deficit > 0) loss[i] = Math.min(grid.data[i], deficit * erode) / dt
    else gain[i] = (-deficit * settle) / dt
  }
  const erosion = createRaster(grid, loss),
    deposition = createRaster(grid, gain)
  const step = { tick: bed.tick + 1, dt, capacity: Number.MAX_VALUE }
  const settled = advanceSurfaceState(bed, {
    ...step,
    rain: deposition,
    drainage: erosion,
    diffusion: 0,
  })
  const moving = advanceSurfaceState(suspended, {
    ...step,
    rain: erosion,
    drainage: deposition,
    diffusion,
  })
  const total = bed.massKg + suspended.massKg
  if (Math.abs(settled.massKg + moving.massKg - total) > 1e-5 * total)
    fail(
      'material.environment',
      ['sediment', 'balance'],
      'Transport exceeded the sediment mass tolerance',
    )
  return { bed: settled, suspended: moving, erosion, deposition }
}
