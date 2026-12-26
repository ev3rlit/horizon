import type { Id } from '../../ir/types'
import {
  cascadesOf,
  cascadeWaves,
  spectrumOf,
  waveLoop,
  waveFrequency,
  type Cascade,
  type CascadeOptions,
  type Sea,
  type Spectrum,
  type WaveSystem,
} from './spectrum'
import { createFourier } from './fourier'

/** Waves on the CPU: the same numbers that the shaders get, for the host and for game logic. */

export type FoamOptions = Readonly<{
  /** Share of the water under fresh foam, or null for what the wind makes. */
  coverage: number | null
  /** Seconds in which foam fades to 1/e. Whitecaps at sea have about 3.5 s. */
  decay: number
}>
/** Waves as a document holds them. */
export type WaveDeclaration = Readonly<{
  sea: Sea
  seed: number
  /** How far crests move together: 1 is the movement of real deep water. */
  choppiness: number
  foam: FoamOptions
}> &
  ((Readonly<{ kind: 'spectral' }> & CascadeOptions) | Readonly<{ kind: 'trains'; count: number }>)
export type SeaOptions = Readonly<{
  /** What the sea is made of. Their variances add up. */
  systems: readonly WaveSystem[]
  /** Depth that all waves feel, m. Null is deep water. */
  depth?: number | null
  /** Shortest waves, m. */
  shortest?: number
  seed?: number
  choppiness?: number
  foam?: Partial<FoamOptions>
}>
export type SpectralOptions = SeaOptions & Readonly<{ spectral?: Partial<CascadeOptions> }>
/** Fills in what was left out. */
export function declareWaves(options: SeaOptions) {
  const { systems, depth = null, shortest = 0.01, seed = 1, choppiness = 1, foam } = options
  return {
    sea: { systems, depth, shortest },
    seed,
    choppiness,
    foam: { coverage: null, decay: 3.5, ...foam },
  } as const
}

/** One long-crested wave. */
export type Train = Readonly<{
  /** Wave vector, rad/m. */
  k: readonly [number, number]
  amplitude: number
  /** At time 0 in the origin of the world, rad. */
  phase: number
  /** Turns per `waveLoop`. */
  turns: number
}>
/** Chooses trains that have the variance of a spectrum: one from each of `count` ranges of wave
 * numbers, in the direction in which a random share of the range travels. */
export function trainsOf(spectrum: Spectrum, count: number, seed: number): readonly Train[] {
  const [first, last] = [spectrum.peak * 0.5, Math.min(spectrum.peak * 60, spectrum.range[1])]
  const edge = (i: number) => (i <= 0 ? 0 : i >= count ? last : first * (last / first) ** (i / count))
  let state = seed >>> 0
  const random = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return Array.from({ length: count }, (_, i) => {
    const size =
      Math.max(edge(i), first * 0.8) *
      (edge(i + 1) / Math.max(edge(i), first * 0.8)) ** (0.3 + 0.4 * random())
    const shares = Array.from({ length: 64 }, (_, d) => {
      const angle = (2 * Math.PI * d) / 64
      return spectrum.density(size * Math.cos(angle), size * Math.sin(angle))
    })
    let rest = shares.reduce((a, b) => a + b, 0) * random()
    let at = shares.findIndex((share) => (rest -= share) <= 0)
    if (at < 0) at = 0
    const angle = (2 * Math.PI * (at + random() - 0.5)) / 64
    return {
      k: [size * Math.cos(angle), size * Math.sin(angle)] as const,
      amplitude: Math.sqrt(2 * spectrum.variance(edge(i), edge(i + 1))),
      phase: 2 * Math.PI * random(),
      turns: Math.round((waveFrequency(size, spectrum.sea.depth) * waveLoop) / (2 * Math.PI)),
    }
  })
}

/** Speed of the strongest wind of a sea, m/s. */
const windOf = (sea: Sea, wind: (id: Id) => readonly number[]): number =>
  Math.max(
    0,
    ...sea.systems.map((system) => {
      if (system.kind !== 'windSea') return 0
      const known = 'length' in system.wind ? system.wind : wind(system.wind.id)
      return Math.hypot(known[0], known[known.length - 1])
    }),
  )
/** Value that a normal distribution stays below with a probability (Abramowitz and Stegun 26.2.23). */
function quantile(p: number): number {
  if (p > 0.5) return -quantile(1 - p)
  const t = Math.sqrt(-2 * Math.log(Math.max(p, 1e-12)))
  return -(
    t -
    (2.515517 + 0.802853 * t + 0.010328 * t * t) /
      (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3)
  )
}

/** Everything that follows from a declaration and the winds of a moment. */
export type SolvedWaves = Readonly<{
  declaration: WaveDeclaration
  spectrum: Spectrum
  /** Empty for trains. */
  cascades: readonly Cascade[]
  /** Empty for cascades. */
  trains: readonly Train[]
  /** Significant height of each cascade, or of all trains, m. */
  heights: readonly number[]
  /** Foam appears where the water is pressed together to less than this share of its area. */
  thresholds: readonly number[]
  /** Variance of slopes in waves that neither cascades nor trains hold. */
  rest: number
}>
/** Waves shorter than this break without foam that anybody sees, m. */
const foaming = 1
export function solveWaves(
  declaration: WaveDeclaration,
  wind?: (id: Id) => readonly number[],
): SolvedWaves {
  const spectrum = spectrumOf(declaration.sea, wind)
  const { choppiness, foam, seed } = declaration
  const spectral = declaration.kind === 'spectral'
  const cascades = spectral ? cascadesOf(spectrum, declaration) : []
  const trains = spectral ? [] : trainsOf(spectrum, declaration.count, seed)
  // Monahan and O'Muircheartaigh 1980. A third of it is fresh, the rest is what fades.
  const speed = windOf(declaration.sea, wind ?? (() => [0, 0]))
  const coverage = foam.coverage ?? Math.min((3.84e-6 * speed ** 3.41) / 3, 0.3)
  const bands = spectral
    ? cascades.map(({ band }) => band)
    : [[0, trains.length ? Math.hypot(...trains.at(-1)!.k) : 0] as const]
  const breaking = Math.max(1, bands.filter(([from]) => (2 * Math.PI) / from > foaming).length)
  return {
    declaration,
    spectrum,
    cascades,
    trains,
    heights: bands.map(([from, to]) => 4 * Math.sqrt(spectrum.variance(from, to))),
    thresholds: bands.map(([from, to]) => {
      if (coverage <= 0 || (from > 0 && (2 * Math.PI) / from < foaming)) return -1e9
      // The area changes by the sum of all k times height, which is close to normally distributed.
      const deviation = choppiness * Math.sqrt(spectrum.slopeVariance(from, to))
      return 1 + deviation * quantile(coverage / breaking)
    }),
    rest: spectrum.slopeVariance(bands.at(-1)![1]),
  }
}

/** Waves at any place and time. */
export type WaveField = Readonly<{
  waves: SolvedWaves
  /** Moves on to a time of the view, s. */
  advance(seconds: number): void
  /** Way from where the water rests at world x and z to where it is now, m. `strength` scales the
   * waves, and in shallow water they break down to what the depth lets stand. */
  displacement(
    x: number,
    z: number,
    strength?: number,
    depth?: number,
  ): readonly [number, number, number]
}>
/** Share of a height that stands in water of a depth: waves break at 0.6 of it (McCowan 1894 has
 * 0.78 for single waves). Without waves it is 1. */
export const standingShare = (height: number, depth: number, runUp: number): number => {
  if (height < 1e-6 || depth > 20 * height) return 1
  const x = (0.6 * Math.max(depth + runUp * height, 0)) / height
  return x / (1 + x ** 4) ** 0.25
}
/** Waves climb this share of their height up a beach. */
export const runUp = 0.15

/** Prepares waves for game logic. `resolution` samples lie along a square of a cascade; the default
 * holds all waves of the picture but the shortest of the last cascade. */
export function createWaveField(
  declaration: WaveDeclaration,
  options: Readonly<{
    resolution?: number
    /** Cascades to evaluate, longest waves first. */
    cascades?: number
    wind?: (id: Id) => readonly number[]
  }> = {},
): WaveField {
  const solved = solveWaves(declaration, options.wind)
  const { trains, heights, cascades } = solved
  const { choppiness, seed } = declaration
  if (declaration.kind === 'trains') {
    let time = 0
    return {
      waves: solved,
      advance: (seconds) => void (time = seconds % waveLoop),
      displacement(x, z, strength = 1, depth = Infinity) {
        const share = strength * standingShare(heights[0] * strength, depth, runUp)
        const sum = [0, 0, 0]
        for (const { k, amplitude, phase, turns } of trains) {
          const angle = k[0] * x + k[1] * z + phase - 2 * Math.PI * ((turns * time) / waveLoop)
          const size = Math.hypot(...k)
          sum[0] -= ((choppiness * k[0]) / size) * amplitude * Math.sin(angle)
          sum[1] += amplitude * Math.cos(angle)
          sum[2] -= ((choppiness * k[1]) / size) * amplitude * Math.sin(angle)
        }
        return [sum[0] * share, sum[1] * share, sum[2] * share]
      },
    }
  }
  const size = Math.min(options.resolution ?? declaration.resolution, declaration.resolution)
  const fourier = createFourier(size)
  const mask = size - 1
  const used = cascades.slice(0, options.cascades).map((cascade, i) => ({
    ...cascade,
    c: Math.cos(cascade.turn) / cascade.size,
    s: Math.sin(cascade.turn) / cascade.size,
    start: cascadeWaves(solved.spectrum, cascade, size, seed + i * 7919),
    // Two real signals fit into one complex transform: x and height, z alone.
    first: new Float64Array(size * size * 2),
    second: new Float64Array(size * size * 2),
  }))
  const advance = (seconds: number) => {
    const part = (seconds % waveLoop) / waveLoop
    for (const { start, first, second, turn } of used) {
      const [c, s] = [Math.cos(turn), Math.sin(turn)]
      for (let m = 0; m < size; m++)
        for (let n = 0; n < size; n++) {
          const at = m * size + n
          const back = ((size - m) & mask) * size + ((size - n) & mask)
          const inverse = start[at * 4 + 3]
          if (!inverse) {
            first[2 * at] = first[2 * at + 1] = second[2 * at] = second[2 * at + 1] = 0
            continue
          }
          const angle = 2 * Math.PI * ((start[at * 4 + 2] * part) % 1)
          const [p, q] = [Math.cos(angle), Math.sin(angle)]
          const [ax, ay] = [start[at * 4], start[at * 4 + 1]]
          const [bx, by] = [start[back * 4], start[back * 4 + 1]]
          const re = ax * p + ay * q + bx * p + by * q
          const im = ay * p - ax * q + bx * q - by * p
          const [i, j] = [n < size / 2 ? n : n - size, m < size / 2 ? m : m - size]
          const length = Math.hypot(i, j)
          const [x, z] = [(i * c - j * s) / length, (i * s + j * c) / length]
          const side = choppiness * x + 1
          first[2 * at] = -im * side
          first[2 * at + 1] = re * side
          second[2 * at] = -im * choppiness * z
          second[2 * at + 1] = re * choppiness * z
        }
      fourier.inverse(first)
      fourier.inverse(second)
    }
  }
  advance(0)
  return {
    waves: solved,
    advance,
    displacement(x, z, strength = 1, depth = Infinity) {
      const sum = [0, 0, 0]
      used.forEach(({ c, s, first, second }, i) => {
        const share = strength * standingShare(heights[i] * strength, depth, runUp)
        const u = (c * x + s * z) * size
        const v = (c * z - s * x) * size
        const [n, m] = [Math.floor(u), Math.floor(v)]
        for (let k = 0; k < 4; k++) {
          const [a, b] = [k & 1, k >> 1]
          const weight = (a ? u - n : 1 - u + n) * (b ? v - m : 1 - v + m) * share
          const at = 2 * (((m + b) & mask) * size + ((n + a) & mask))
          sum[0] += first[at] * weight
          sum[1] += first[at + 1] * weight
          sum[2] += second[at] * weight
        }
      })
      return [sum[0], sum[1], sum[2]]
    },
  }
}
