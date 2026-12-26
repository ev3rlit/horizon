import { fail } from '../../ir/fault'
import { createRaster, type Raster } from '../field'
import { drain, onlyHeights } from './flow'

/** Operators that wear a raster of heights down. They take and return rasters, so they combine with
 * each other and with fields. Work on coarse rasters first and refine them with `resampleRaster`:
 * that is much faster and gives large valleys. */

/** The same value everywhere, or one for each sample. */
export type PerSample = number | Raster
const reader = (value: PerSample, heights: Raster, name: string): ((k: number) => number) => {
  if (typeof value === 'number') return () => value
  if (value.columns !== heights.columns || value.rows !== heights.rows)
    fail(
      'raster',
      [name],
      `${name} needs the grid of the heights. Use resampleRaster`,
      { columns: value.columns, rows: value.rows },
      'validation',
    )
  return (k) => value.data[k * value.channels]
}
function positive(values: Readonly<Record<string, number>>, zero: readonly string[] = []): void {
  for (const [name, value] of Object.entries(values))
    if (!(value > 0 || (value === 0 && zero.includes(name))) || !Number.isFinite(value))
      fail(
        'erosion',
        [name],
        `${name} must be a positive number`,
        { value: String(value) },
        'validation',
      )
}

export type StreamOptions = Readonly<{
  /** Rise of the ground, m per year. Mountains rise by 1e-4 to 5e-3. */
  uplift: PerSample
  /** How fast streams cut, 1/year for `concavity` 0.5. Rock has 1e-7 to 1e-4. */
  erodibility: PerSample
  /** Power of the drainage area, m of the stream power law. */
  concavity?: number
  /** Steepest angle that slopes keep, rad: what is steeper slides into the stream below. Without it
   * small streams leave needles between them, more so the finer the raster is. */
  angle?: PerSample
  /** Creep of soil downhill, which rounds ridges, m^2 per year. */
  diffusion?: number
  /** Years per step. The solver is implicit, so long steps are stable. */
  years: number
  steps: number
}>
/** Lets mountains rise while streams cut them: dh/dt = uplift - erodibility * area^m * slope. After
 * many steps ridges and valleys drain everywhere, as in nature. Solved as in Braun and Willett 2013,
 * for terrain as in Cordonnier et al. 2016. Samples on the border are outlets and keep their heights. */
export function streamErosion(heights: Raster, options: StreamOptions): Raster {
  onlyHeights(heights)
  const { concavity = 0.5, diffusion = 0, years, steps } = options
  positive({ concavity, diffusion, years, steps }, ['diffusion', 'steps'])
  const { columns, rows, spacing } = heights
  const uplift = reader(options.uplift, heights, 'uplift')
  const erodibility = reader(options.erodibility, heights, 'erodibility')
  const angle = options.angle === undefined ? null : reader(options.angle, heights, 'angle')
  let now = Float32Array.from(heights.data)
  const area = new Float64Array(now.length)
  for (let step = 0; step < steps; step++) {
    const { receiver, order, surface } = drain(createRaster(heights, now))
    area.fill(spacing ** 2)
    for (let n = order.length - 1; n >= 0; n--) {
      const k = order[n]
      if (receiver[k] !== k) area[receiver[k]] += area[k]
    }
    for (const k of order) {
      const below = receiver[k]
      if (below === k) continue
      const risen = now[k] + years * uplift(k)
      // Streams do not cut the floor of a lake.
      if (surface[k] > now[k]) {
        now[k] = risen
        continue
      }
      const straight = k - below === 1 || below - k === 1 || Math.abs(k - below) === columns
      const length = straight ? spacing : spacing * Math.SQRT2
      const cut = (erodibility(k) * years * area[k] ** concavity) / length
      now[k] = now[below] < risen ? (risen + cut * now[below]) / (1 + cut) : risen
      if (angle) now[k] = Math.min(now[k], now[below] + Math.tan(angle(k)) * length)
    }
    if (diffusion > 0) now = creep(now, columns, rows, (diffusion * years) / spacing ** 2)
  }
  return createRaster(heights, now)
}
/** Diffusion in explicit steps that are short enough to be stable. */
function creep(from: Float32Array<ArrayBuffer>, columns: number, rows: number, amount: number) {
  const rounds = Math.ceil(amount / 0.2)
  let [now, next] = [from, Float32Array.from(from)]
  for (let round = 0; round < rounds; round++) {
    for (let j = 1; j < rows - 1; j++)
      for (let i = 1; i < columns - 1; i++) {
        const k = j * columns + i
        const around = now[k - 1] + now[k + 1] + now[k - columns] + now[k + columns]
        next[k] = now[k] + (amount / rounds) * (around - 4 * now[k])
      }
    ;[now, next] = [next, now]
  }
  return now
}

export type SlideOptions = Readonly<{
  /** Steepest angle at which material stays, rad. Scree rests at 0.6 to 0.7. */
  angle: PerSample
  steps: number
}>
/** Lets material that lies too steep slide down until it rests (Musgrave et al. 1989). The amount of
 * material stays the same. */
export function slideErosion(heights: Raster, options: SlideOptions): Raster {
  onlyHeights(heights)
  const { columns, rows, spacing } = heights
  const angle = reader(options.angle, heights, 'angle')
  positive({ steps: options.steps }, ['steps'])
  const now = Float64Array.from(heights.data)
  const change = new Float64Array(now.length)
  const offsets = [1, columns + 1, columns, columns - 1]
  for (let step = 0; step < options.steps; step++) {
    change.fill(0)
    let moved = false
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < columns; i++) {
        const k = j * columns + i
        for (let d = 0; d < 4; d++) {
          const x = i + (d === 3 ? -1 : d === 2 ? 0 : 1)
          if (x < 0 || x >= columns || (d > 0 && j === rows - 1)) continue
          const other = k + offsets[d]
          const [high, low] = now[k] > now[other] ? [k, other] : [other, k]
          const rest = Math.tan(angle(high)) * spacing * (d & 1 ? Math.SQRT2 : 1)
          const excess = now[high] - now[low] - rest
          if (excess <= 0) continue
          // Eight neighbours can ask at once, and half the excess would level the slope.
          change[high] -= excess / 10
          change[low] += excess / 10
          moved = true
        }
      }
    if (!moved) break
    for (let k = 0; k < now.length; k++) now[k] += change[k]
  }
  return createRaster(heights, Float32Array.from(now))
}

export type WaterOptions = Readonly<{
  /** Rain, m per second of the simulation. */
  rain: PerSample
  /** Share of the water that dries up per second. */
  evaporation: number
  /** Sediment that a metre of water per second carries down a slope of 1, as a share of the water. */
  capacity: number
  /** Speed at which water takes up ground below its capacity, and drops it above, 1/s. */
  dissolving: PerSample
  settling: number
  /** Length of a step, s. The width of a sample over the speed of the water limits it. */
  seconds: number
  steps: number
}>
/** What a simulation of water leaves behind. */
export type WaterResult = Readonly<{
  heights: Raster
  /** Depth of the water, m. */
  water: Raster
  /** What was laid down (positive) or taken away, m. */
  deposit: Raster
  /** Amount of water that ran through each sample per second at the end, m^2/s. */
  flow: Raster
}>
/** Lets rain run over the ground, which takes up sediment on steep slopes and lays it down where it
 * slows down: gullies, fans and flat valley floors. It is the pipe model of Mei et al. 2007. Ground
 * and sediment together stay the same, but for what leaves over the border. */
export function waterErosion(heights: Raster, options: WaterOptions): WaterResult {
  onlyHeights(heights)
  const { evaporation, capacity, settling, seconds, steps } = options
  positive({ evaporation, capacity, settling, seconds, steps }, ['evaporation', 'settling', 'steps'])
  const { columns, rows, spacing } = heights
  const rain = reader(options.rain, heights, 'rain')
  const dissolving = reader(options.dissolving, heights, 'dissolving')
  const count = columns * rows
  const gravity = 9.81
  const ground = Float32Array.from(heights.data)
  const water = new Float32Array(count)
  let sediment = new Float32Array(count)
  let carried = new Float32Array(count)
  const flow = new Float32Array(count)
  const moved = new Float32Array(count)
  // Flow out of each sample to the right, the left, down and up the raster, m^3/s.
  const [right, left, down, up] = Array.from({ length: 4 }, () => new Float32Array(count))
  const speed = new Float32Array(count)
  const rains = Float32Array.from(ground, (_, k) => rain(k) * seconds)
  const takes = Float32Array.from(ground, (_, k) => Math.min(1, dissolving(k) * seconds))
  const settles = Math.min(1, settling * seconds)
  const push = seconds * gravity * spacing
  const tile = spacing ** 2
  const dries = Math.max(0, 1 - evaporation * seconds)
  const [lastColumn, lastRow] = [columns - 1, rows - 1]
  for (let step = 0; step < steps; step++) {
    for (let k = 0; k < count; k++) water[k] += rains[k]
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, k++) {
        const own = water[k]
        const level = ground[k] + own
        // Water leaves over the border as over a small step.
        const a = i < lastColumn ? level - ground[k + 1] - water[k + 1] : own
        const b = i > 0 ? level - ground[k - 1] - water[k - 1] : own
        const c = j < lastRow ? level - ground[k + columns] - water[k + columns] : own
        const d = j > 0 ? level - ground[k - columns] - water[k - columns] : own
        const r = Math.max(0, right[k] + push * a)
        const l = Math.max(0, left[k] + push * b)
        const n = Math.max(0, down[k] + push * c)
        const u = Math.max(0, up[k] + push * d)
        const all = (r + l + n + u) * seconds
        // No more leaves than there is.
        const share = all > own * tile ? (own * tile) / all : 1
        right[k] = r * share
        left[k] = l * share
        down[k] = n * share
        up[k] = u * share
      }
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, k++) {
        const fromLeft = i > 0 ? right[k - 1] : 0
        const fromRight = i < lastColumn ? left[k + 1] : 0
        const fromUp = j > 0 ? down[k - columns] : 0
        const fromDown = j < lastRow ? up[k + columns] : 0
        const gained = fromLeft + fromRight + fromUp + fromDown - right[k] - left[k] - down[k] - up[k]
        const before = water[k]
        water[k] = Math.max(0, before + (seconds * gained) / tile)
        const along = (fromLeft - left[k] + right[k] - fromRight) / 2
        const across = (fromUp - up[k] + down[k] - fromDown) / 2
        flow[k] = Math.sqrt(along * along + across * across) / spacing
        // Thin films would get any speed.
        speed[k] = Math.min(flow[k] / Math.max((before + water[k]) / 2, 1e-3), spacing / seconds)
      }
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, k++) {
        const x = ground[i < lastColumn ? k + 1 : k] - ground[i > 0 ? k - 1 : k]
        const z = ground[j < lastRow ? k + columns : k] - ground[j > 0 ? k - columns : k]
        const rise = Math.sqrt(x * x + z * z) / (2 * spacing)
        const steep = Math.max(rise / Math.sqrt(rise * rise + 1), 0.01)
        const missing = capacity * steep * speed[k] * Math.min(water[k], 1) - sediment[k]
        // It never moves more ground than makes the slope around it level.
        moved[k] = Math.min(missing * (missing > 0 ? takes[k] : settles), rise * spacing * 0.25)
      }
    carried.fill(0)
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < columns; i++, k++) {
        ground[k] -= moved[k]
        const load = sediment[k] + moved[k]
        // Sediment goes along with the share of the water that leaves, so none is lost.
        const all = right[k] + left[k] + down[k] + up[k]
        const out = (all * seconds) / tile
        const share = out > 0 ? out / (water[k] + out) : 0
        if (load < 1e-12 || share === 0) {
          carried[k] += load
          continue
        }
        const each = (load * share) / all
        carried[k] += load * (1 - share)
        if (i < lastColumn) carried[k + 1] += each * right[k]
        if (i > 0) carried[k - 1] += each * left[k]
        if (j < lastRow) carried[k + columns] += each * down[k]
        if (j > 0) carried[k - columns] += each * up[k]
      }
    ;[sediment, carried] = [carried, sediment]
    for (let k = 0; k < count; k++) water[k] *= dries
  }
  // What is still in the water settles where it is.
  for (let k = 0; k < count; k++) ground[k] += sediment[k]
  return {
    heights: createRaster(heights, ground),
    water: createRaster(heights, water),
    deposit: createRaster(
      heights,
      ground.map((value, k) => value - heights.data[k]),
    ),
    flow: createRaster(heights, flow),
  }
}
