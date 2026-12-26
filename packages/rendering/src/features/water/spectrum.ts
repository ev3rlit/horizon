import { freeze } from '../../ir/data'
import { fail } from '../../ir/fault'
import type { Input } from '../../ir/types'
import { latticeRandom } from '../field'

/** What waves are made of: how much of their height lies in which length and direction. */

export const gravity = 9.81
/** Surface tension over density of clean water at 20 degrees Celsius, m^3/s^2. */
const tension = 7.28e-5
/** All waves repeat after this time, so that a clock that wraps does not show. `view.time` wraps
 * there too, s. */
export const waveLoop = 3600
const base = (2 * Math.PI) / waveLoop

/** Velocity of the wind over the ground, m/s, along x and z or x, y and z; also from an input such
 * as `weather.wind`. */
export type Wind = readonly [x: number, z: number] | Input
export type WindSea = Readonly<{
  kind: 'windSea'
  wind: Wind
  /** Length of open water over which the wind blew, m. */
  fetch: number
  /** How much the peak stands out: 3.3 in the North Sea, 1 for a sea that no longer grows. */
  peakedness: number
  /** Gathers the directions of the long waves, 0 to 1 (Horvath 2015). */
  gather: number
}>
export type Swell = Readonly<{
  kind: 'swell'
  /** Significant wave height, m. */
  height: number
  /** Period of the strongest waves, s. */
  period: number
  /** Where they go, along x and z. */
  toward: readonly [x: number, z: number]
  /** Exponent s of cos^2s(angle / 2). Swell from far away has 25 to 75. */
  focus: number
  peakedness: number
}>
/** Waves with one origin, as data. Seas are lists of them. */
export type WaveSystem = WindSea | Swell

const number = (value: number, name: string, low: number, high: number) => {
  if (!(value >= low && value <= high))
    fail(
      'waves',
      [name],
      `${name} must lie between ${low} and ${high}`,
      { value: String(value), minimum: low, maximum: high },
      'validation',
    )
  return value
}
/** Waves that a wind raises, by the spectrum of the JONSWAP experiment (Hasselmann et al. 1973). */
export function windSea(
  options: Readonly<{ wind: Wind; fetch?: number; peakedness?: number; gather?: number }>,
): WindSea {
  const { wind, fetch = 1e5, peakedness = 3.3, gather = 0 } = options
  if ('length' in wind) wind.forEach((value) => number(value, 'wind', -100, 100))
  return freeze({
    kind: 'windSea',
    wind,
    fetch: number(fetch, 'fetch', 1, 1e7),
    peakedness: number(peakedness, 'peakedness', 1, 20),
    gather: number(gather, 'gather', 0, 1),
  })
}
/** Long waves that left the wind that made them. */
export function swell(
  options: Readonly<{
    height: number
    period: number
    toward: readonly [number, number]
    focus?: number
    peakedness?: number
  }>,
): Swell {
  const { height, period, toward, focus = 40, peakedness = 6 } = options
  if (!(Math.hypot(...toward) > 0))
    fail('waves', ['toward'], 'Swell needs a direction', { toward }, 'validation')
  return freeze({
    kind: 'swell',
    height: number(height, 'height', 0, 50),
    period: number(period, 'period', 0.2, 60),
    toward,
    focus: number(focus, 'focus', 0, 500),
    peakedness: number(peakedness, 'peakedness', 1, 20),
  })
}

/** A sea before it is cut into cascades. */
export type Sea = Readonly<{
  systems: readonly WaveSystem[]
  /** Depth that the waves feel everywhere, m; infinite for null. */
  depth: number | null
  /** Shortest waves that exist, m. Below about 5 mm viscosity ends them. */
  shortest: number
}>

// ---------------------------------------------------------------- dispersion

const tanh = (x: number) => (x > 20 ? 1 : Math.tanh(x))
/** Angular frequency of waves with a wave number, rad/s, by gravity and surface tension. */
export const waveFrequency = (k: number, depth: number | null): number =>
  Math.sqrt((gravity * k + tension * k ** 3) * (depth === null ? 1 : tanh(k * depth)))
/** Speed of their energy, m/s. */
export function groupSpeed(k: number, depth: number | null): number {
  const force = gravity * k + tension * k ** 3
  const rise = gravity + 3 * tension * k * k
  if (depth === null) return rise / (2 * Math.sqrt(force))
  const t = tanh(k * depth)
  return (rise * t + force * depth * (1 - t * t)) / (2 * Math.sqrt(force * t))
}
/** The same frequency as a whole number of turns per `waveLoop`. */
export const loopedTurns = (k: number, depth: number | null): number =>
  Math.round(waveFrequency(k, depth) / base)

/** Wave number of a frequency. */
export function waveNumber(frequency: number, depth: number | null): number {
  let [low, high] = [0, 1e5]
  for (let i = 0; i < 80; i++) {
    const middle = i < 40 ? Math.sqrt(Math.max(low, 1e-7) * high) : (low + high) / 2
    if (waveFrequency(middle, depth) < frequency) low = middle
    else high = middle
  }
  return (low + high) / 2
}

// ---------------------------------------------------------------- spectra

/** Logarithm of the gamma function for x >= 0.5 (Lanczos). */
function logGamma(x: number): number {
  const c = [
    76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2,
    -0.5395239384953e-5,
  ]
  const t = x + 5.5
  const sum = c.reduce((all, value, i) => all + value / (x + 1 + i), 1.000000000190015)
  return (x + 0.5) * Math.log(t) - t + Math.log((2.5066282746310005 * sum) / x)
}
/** Factor that makes the integral of cos^2s(angle / 2) over all directions 1. */
export const spreadFactor = (s: number): number =>
  Math.exp((2 * s - 1) * Math.LN2 + 2 * logGamma(s + 1) - logGamma(2 * s + 1)) / Math.PI

/** A system whose wind is known. */
type Shape = Readonly<{
  /** Frequency of the strongest waves, rad/s. */
  peak: number
  /** Direction of travel, rad from +x towards +z. */
  toward: number
  /** Density of the variance of the height over the frequency, m^2 s/rad. */
  density(frequency: number): number
  /** Exponent of the spread of directions. */
  spread(frequency: number): number
}>
const jonswap = (level: number, peak: number, peakedness: number) => (w: number) => {
  if (w <= 0) return 0
  const width = w <= peak ? 0.07 : 0.09
  const r = Math.exp(-((w - peak) ** 2) / (2 * (width * peak) ** 2))
  return (level / w ** 5) * Math.exp(-1.25 * (peak / w) ** 4) * peakedness ** r
}
/** Shallow water holds less of the long waves (Kitaigorodskii et al. 1975, used by the TMA
 * spectrum of Bouws et al. 1985). */
export function shallowFactor(frequency: number, depth: number | null): number {
  if (depth === null) return 1
  const w = frequency * Math.sqrt(depth / gravity)
  if (w <= 1) return 0.5 * w * w
  return w < 2 ? 1 - 0.5 * (2 - w) ** 2 : 1
}
function shapeOf(system: WaveSystem, depth: number | null, wind: readonly number[]): Shape | null {
  if (system.kind === 'swell') {
    const peak = (2 * Math.PI) / system.period
    const plain = jonswap(1, peak, system.peakedness)
    const whole = integrate(plain, peak * 0.3, peak * 30)
    return {
      peak,
      toward: Math.atan2(system.toward[1], system.toward[0]),
      density: (w) => (plain(w) * (system.height / 4) ** 2) / whole,
      spread: (w) => system.focus * Math.min(w / peak, peak / w) ** 2,
    }
  }
  const [x, z] = wind.length > 2 ? [wind[0], wind[2]] : wind
  const speed = Math.hypot(x, z)
  if (speed < 0.3) return null
  // Past this fetch the sea no longer grows: its peak keeps pace with the wind (Pierson and
  // Moskowitz 1964, 0.855 g / U).
  const reach = Math.min((gravity * system.fetch) / speed ** 2, 17036)
  const peak = (22 * gravity) / speed / Math.cbrt(reach)
  const level = 0.076 * reach ** -0.22 * gravity ** 2
  const deep = jonswap(level, peak, system.peakedness)
  const age = (speed * peak) / gravity
  return {
    peak,
    toward: Math.atan2(z, x),
    density: (w) => deep(w) * shallowFactor(w, depth),
    // Hasselmann et al. 1980, with the swell of Horvath 2015.
    spread(w) {
      const own =
        w <= peak
          ? 6.97 * (w / peak) ** 4.06
          : 9.77 * (w / peak) ** (-2.33 - 1.45 * Math.max(age - 1.17, 0))
      return own + 16 * Math.tanh(peak / w) * system.gather ** 2
    },
  }
}
/** Integral over even steps of the logarithm. */
function integrate(f: (x: number) => number, from: number, to: number, steps = 2000): number {
  const step = Math.log(to / from) / steps
  let sum = 0
  for (let i = 0; i < steps; i++) {
    const x = from * Math.exp((i + 0.5) * step)
    sum += f(x) * x
  }
  return sum * step
}

/** Numbers of a sea in known winds, with everything that a loop over many waves needs in tables. */
export type Spectrum = Readonly<{
  sea: Sea
  /** Variance of the height per area of wave numbers, m^4, for a wave vector in rad/m. */
  density(kx: number, kz: number): number
  /** Variance of the height, m^2, in waves with wave numbers in a range. */
  variance(from?: number, to?: number): number
  /** The same of the slope along both axes together. */
  slopeVariance(from?: number, to?: number): number
  /** Longest and shortest wave number with noticeable waves, rad/m. */
  range: readonly [number, number]
  /** Wave number of the longest peak, rad/m. */
  peak: number
}>
/** Resolves the winds of a sea and prepares its spectrum. `wind` answers inputs. */
export function spectrumOf(sea: Sea, wind: (id: string) => readonly number[] = noInput): Spectrum {
  const { depth, shortest } = sea
  const shapes = sea.systems.flatMap((system) => {
    const blown = system.kind === 'windSea' ? system.wind : null
    const known = blown && ('length' in blown ? blown : wind(blown.id))
    const shape = shapeOf(system, depth, known ?? [])
    return shape ? [shape] : []
  })
  const last = (2 * Math.PI) / shortest
  const peaks = shapes.map(({ peak }) => waveNumber(peak, depth))
  const peak = peaks.length ? Math.min(...peaks) : 1
  const first = Math.min(peak * 0.15, last / 2)
  // One table per system: the density without directions, the exponent and its factor.
  const count = 1024
  const scale = (count - 1) / Math.log(last / first)
  const tables = shapes.map((shape) => {
    const table = new Float64Array(count * 3)
    for (let i = 0; i < count; i++) {
      const k = first * Math.exp(i / scale)
      const w = waveFrequency(k, depth)
      const s = shape.spread(w)
      table.set([shape.density(w) * groupSpeed(k, depth), s, spreadFactor(s)], i * 3)
    }
    return { table, x: Math.cos(shape.toward), z: Math.sin(shape.toward) }
  })
  const even = (k: number) => {
    const at = Math.log(k / first) * scale
    if (!(at >= 0 && at < count - 1)) return 0
    const i = Math.floor(at)
    return tables.reduce(
      (sum, { table }) => sum + table[i * 3] + (table[i * 3 + 3] - table[i * 3]) * (at - i),
      0,
    )
  }
  const over =
    (power: number) =>
    (from = 0, to = Infinity) => {
      const [a, b] = [Math.max(from, first), Math.min(to, last)]
      return a < b ? integrate((k) => even(k) * k ** power, a, b) : 0
    }
  return {
    sea,
    range: [first, last],
    peak,
    variance: over(0),
    slopeVariance: over(2),
    density(kx, kz) {
      const k = Math.hypot(kx, kz)
      const at = Math.log(k / first) * scale
      if (!(at >= 0 && at < count - 1)) return 0
      const i = Math.floor(at) * 3
      const f = at - Math.floor(at)
      let sum = 0
      for (const { table, x, z } of tables) {
        const level = table[i] + (table[i + 3] - table[i]) * f
        const s = table[i + 1] + (table[i + 4] - table[i + 1]) * f
        const factor = table[i + 2] + (table[i + 5] - table[i + 2]) * f
        // cos^2(angle / 2) = (1 + cos(angle)) / 2
        const half = Math.max((1 + (kx * x + kz * z) / k) / 2, 1e-12)
        sum += level * factor * half ** s
      }
      return sum / k
    },
  }
}
const noInput = (id: string): never =>
  fail('waves', ['wind', id], `The wind comes from the input ${id}, which is not known here`, { id })

/** Mean height of the highest third of the waves, m. */
export const significantHeight = (spectrum: Spectrum): number => 4 * Math.sqrt(spectrum.variance())

// ---------------------------------------------------------------- cascades

/** A square of water that repeats, with waves of one range of lengths. */
export type Cascade = Readonly<{
  /** Width of the square, m. */
  size: number
  /** Angle by which it is turned, so that the squares of cascades do not line up, rad. */
  turn: number
  /** Its waves have wave numbers from the first up to the second, rad/m. */
  band: readonly [number, number]
}>
export type CascadeOptions = Readonly<{
  count: number
  resolution: number
  largest: number | null
  smallest: number
}>
/** Waves across a square at the start of its band. Fewer would repeat too visibly. */
const waves = 7
/** Cuts a spectrum into bands that do not overlap. */
export function cascadesOf(spectrum: Spectrum, options: CascadeOptions): readonly Cascade[] {
  const { count, resolution, smallest } = options
  const [first, last] = spectrum.range
  // In steps, so that a wind that changes a little does not change the squares.
  const wanted = smallest * 2 ** Math.round(Math.log2((9 * 2 * Math.PI) / spectrum.peak / smallest))
  const largest = Math.max(options.largest ?? wanted, smallest * 2 ** (count - 1))
  const ratio = count > 1 ? (largest / smallest) ** (1 / (count - 1)) : 1
  const finest = 0.8 * Math.PI * resolution
  return Array.from({ length: count }, (_, i) => {
    const size = largest / ratio ** i
    const end = Math.min(finest / size, last)
    return {
      size,
      turn: i * 2.399963,
      band: [
        i ? Math.min((2 * Math.PI * waves) / size, finest / (size * ratio)) : first,
        i < count - 1 ? Math.min((2 * Math.PI * waves * ratio) / size, end) : end,
      ],
    }
  })
}

/** Two numbers with a normal distribution that belong to a wave. */
function gaussian(n: number, m: number, seed: number): readonly [number, number] {
  const [a, b] = latticeRandom(n, m, 0, seed)
  const size = Math.sqrt(-2 * Math.log(1 - a))
  return [size * Math.cos(2 * Math.PI * b), size * Math.sin(2 * Math.PI * b)]
}
/** The waves of a square at time 0, four numbers each: the complex amplitude of what travels along
 * the wave vector, turns per `waveLoop`, and 1 / wave number. Wave (n, m) lies at n modulo the
 * resolution, so a coarser table has the same long waves. */
export function cascadeWaves(
  spectrum: Spectrum,
  cascade: Cascade,
  resolution: number,
  seed: number,
): Float32Array {
  const { size, turn, band } = cascade
  const step = (2 * Math.PI) / size
  const [c, s] = [Math.cos(turn), Math.sin(turn)]
  const out = new Float32Array(resolution * resolution * 4)
  const half = resolution / 2
  const reach = Math.min(half - 1, Math.ceil(band[1] / step))
  for (let m = -reach; m <= reach; m++)
    for (let n = -reach; n <= reach; n++) {
      const k = Math.hypot(n, m) * step
      if (k < band[0] || k >= band[1] || k === 0) continue
      const at = (((m + resolution) % resolution) * resolution + ((n + resolution) % resolution)) * 4
      const [kx, kz] = [(n * c - m * s) * step, (n * s + m * c) * step]
      const [a, b] = gaussian(n, m, seed)
      // Half of the variance is in the wave itself and half in its complex conjugate.
      const size_ = 0.5 * Math.sqrt(spectrum.density(kx, kz)) * step
      out[at] = a * size_
      out[at + 1] = b * size_
      out[at + 2] = loopedTurns(k, spectrum.sea.depth)
      out[at + 3] = 1 / k
    }
  return out
}
