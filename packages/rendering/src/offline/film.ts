/** Path accumulation, explicitly owned by one output view. @module */
import { fail } from '../ir/fault'
import { binaryKey } from './identity'
import type { Integrator } from './types'
import { checkpoints, layers, tileLayout, type FilmStore, type Sums, type Rect } from './film/checkpoint'
export { memoryFilmStore, type FilmStore, type FilmWriter } from './film/checkpoint'
export { displayFilm, type FilmDisplay } from './film/display'

export type FilmOptions = Readonly<{
  width: number
  height: number
  /** Accumulation key, independent of target SPP, tile order or display. */
  key: string
  /** Total sample count per pixel at this shutter time. */
  spp: number
  shutter?: number
  checkpoint?: FilmStore
  resume?: boolean
  order?: 'forward' | 'reverse'
  signal?: AbortSignal
  authorize?: () => boolean
  onProgress?: (progress: { tile: number; count: number; paths: number }) => void
}>

export type FilmCenter = {
  /** Distance in metres. Instance -1 marks a miss. */
  depth: Float64Array
  normal: Float64Array
  instance: Int32Array
}

/** Linear RGB averages. Variance is unbiased sample variance in luminance.
 * Paths counts only new transport samples, excluding centre rays and restored prefixes. */
export type Film = Omit<Sums, 'mean' | 'correction'> &
  FilmCenter & {
    key: string
    width: number
    height: number
    paths: number
    /** Worst absolute discrepancy between independent path sums and summed layer averages. */
    maxPassError: number
    /** Absolute discrepancy before compensating roundoff. Diagnostic, not a clamp. */
    maxRoundingError?: number
  }

const dimensions = (width: number, height: number) => {
  if (
    ![width, height].every((x) => Number.isSafeInteger(x) && x > 0 && x <= 16384) ||
    width * height > 2 ** 25
  )
    fail('film.size', ['film', 'size'], 'Invalid film dimensions', { width, height })
}
function allocate(width: number, height: number, key: string): Film {
  const pixels = width * height
  const rgb = () => new Float64Array(pixels * 3)
  return {
    width,
    height,
    key,
    paths: 0,
    maxPassError: 0,
    maxRoundingError: 0,
    emission: rgb(),
    direct: rgb(),
    indirect: rgb(),
    radiance: rgb(),
    counts: new Uint32Array(pixels),
    variance: new Float64Array(pixels),
    depth: new Float64Array(pixels),
    normal: rgb(),
    instance: new Int32Array(pixels).fill(-1),
  }
}
function invalid(x: number, y: number): never {
  fail('film.invalid', ['film', x, y], 'Nonfinite sample or invalid centre hit')
}

// Knuth TwoSum. The high word follows the original order, and the low
// word preserves the bits lost in each addition. In particular a very bright
// source cannot erase a small indirect term in the independent path sum.
function lost(a: number, b: number, s: number) {
  const z = s - a
  return a - (s - z) + (b - z)
}
function increment(hi: Float64Array, i: number, lo: Float64Array, j: number, value: number) {
  const a = hi[i],
    sum = a + value
  lo[j] += lost(a, value, sum)
  hi[i] = sum
}
function finishChannel(f: Film, lo: Float64Array, i: number, c: number, n: number) {
  const j = i * 3 + c,
    k = i * 12 + c
  const a = f.emission[j],
    b = f.direct[j],
    d = f.indirect[j],
    r = f.radiance[j]
  const ab = a + b,
    sum = ab + d,
    diff = sum - r
  const residual =
    lost(a, b, ab) + lost(ab, d, sum) + lost(sum, -r, diff) + lo[k] + lo[k + 3] + lo[k + 6] - lo[k + 9]
  const error = Math.abs(diff + residual) / n
  f.maxPassError = Math.max(f.maxPassError, error)
  f.maxRoundingError = Math.max(f.maxRoundingError ?? 0, Math.abs(a / n + b / n + d / n - r / n))
  f.emission[j] = (a + lo[k]) / n
  f.direct[j] = (b + lo[k + 3]) / n
  f.indirect[j] = (d + lo[k + 6]) / n
  f.radiance[j] = f.emission[j] + f.direct[j] + f.indirect[j]
  if (!Number.isFinite(error) || !Number.isFinite(f.radiance[j]))
    fail('film.invalid', ['radiance', j], 'Nonfinite linear decomposition')
}

/** Unjittered depth and identity at frame centre, independent of shutter times and path counts. */
export async function sampleCenter(
  integrator: Pick<Integrator, 'center'>,
  width: number,
  height: number,
  check: () => void = () => {},
  target?: FilmCenter,
): Promise<FilmCenter> {
  dimensions(width, height)
  const pixels = width * height
  const result = target ?? {
    depth: new Float64Array(pixels),
    normal: new Float64Array(3 * pixels),
    instance: new Int32Array(pixels),
  }
  let nextYield = performance.now() + 24
  check()
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const hit = integrator.center(x, y)
      if (
        !Number.isFinite(hit.depth) ||
        hit.depth < 0 ||
        !Number.isInteger(hit.instance) ||
        hit.instance < -1 ||
        hit.instance > 0x7fffffff ||
        !hit.normal.every(Number.isFinite)
      )
        invalid(x, y)
      result.depth[i] = hit.depth
      result.instance[i] = hit.instance
      result.normal.set(hit.normal, 3 * i)
    }
    if (performance.now() >= nextYield) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      check()
      nextYield = performance.now() + 24
    }
  }
  check()
  return result
}

/** Each pixel visits the prefix [0, spp) in order. Checkpoint sums never contain divided values. */
export function renderFilm(integrator: Integrator, options: FilmOptions): Promise<Film> {
  return runFilm(options, {
    batchSize: 1,
    centers: (film, check) => sampleCenter(integrator, options.width, options.height, check, film),
    trace(tiles, from, end, sums) {
      const { mean, counts, emission, direct, indirect, radiance, variance, correction } = sums
      for (const tile of tiles)
        for (let y = tile.y; y < tile.y + tile.height; y++)
          for (let x = tile.x; x < tile.x + tile.width; x++) {
            const i = y * options.width + x
            for (let index = from; index < end; index++) {
              const layer = integrator.sample(x, y, index)
              let luminance = 0
              for (let c = 0; c < 3; c++) {
                const e = layer.emission[c],
                  d = layer.direct[c],
                  b = layer.indirect[c]
                const a = e + d,
                  value = a + b
                if (!Number.isFinite(value)) invalid(x, y)
                const p = i * 3 + c,
                  q = i * 12 + c
                increment(emission, p, correction, q, e)
                increment(direct, p, correction, q + 3, d)
                increment(indirect, p, correction, q + 6, b)
                increment(radiance, p, correction, q + 9, value)
                correction[q + 9] += lost(e, d, a) + lost(a, b, value)
                luminance += value * (c === 0 ? 0.2126 : c === 1 ? 0.7152 : 0.0722)
              }
              const delta = luminance - mean[i]
              mean[i] += delta / (index + 1)
              variance[i] += delta * (luminance - mean[i])
            }
            counts[i] = end
          }
    },
  })
}

export type FilmKernel = {
  batchSize: number
  centers: (film: FilmCenter, check: () => void) => Promise<unknown>
  trace: (tiles: Rect[], from: number, end: number, sums: Sums) => void
  prefix?: (count: number, sums: Sums) => void
}

/** The scheduler alone owns checkpoints, cancellation, progress and publication.
 * A batch kernel may work on disjoint tiles, never on overlapping pixel prefixes. */
export async function runFilm(options: FilmOptions, kernel: FilmKernel): Promise<Film> {
  const {
    width,
    height,
    key,
    spp,
    shutter = 0,
    order = 'forward',
    checkpoint,
    resume = false,
    authorize,
    signal,
    onProgress,
  } = options
  dimensions(width, height)
  if (
    !key ||
    typeof key !== 'string' ||
    !Number.isInteger(shutter) ||
    shutter < 0 ||
    shutter > 3 ||
    !Number.isInteger(spp) ||
    spp < 1 ||
    spp > 0xffffffff ||
    !['forward', 'reverse'].includes(order)
  )
    fail(
      'film.options',
      ['film'],
      'Invalid accumulation identity, sample count, shutter index or tile order',
    )
  if (resume && !checkpoint)
    fail('resume.missing', ['checkpoint'], 'An explicit checkpoint is required to resume')
  const check = () => {
    if (signal?.aborted || authorize?.() === false)
      fail('job.cancelled', ['film'], 'View cancelled or superseded', { needs: 'view.live' })
  }
  check()
  const film = allocate(width, height, key)
  const mean = new Float64Array(width * height)
  const { counts, variance } = film
  const correction = new Float64Array(width * height * 12)
  const sums = { ...film, mean, correction }
  const tiles = tileLayout(width, height)
  const writer = checkpoint?.open()
  try {
    const save =
      writer &&
      (await checkpoints(writer, { key, width, height, shutter }, tiles, sums, spp, resume, check))
    let nextYield = performance.now() + 24
    if (order === 'reverse') tiles.reverse()
    // A restored tile may end anywhere, even in the middle of a four-path batch.
    // Advance the lagging tiles to the next common boundary first.
    let from = counts.reduce((a, b) => Math.min(a, b), spp)
    while (from < spp) {
      const end = Math.min(spp, from + 4)
      const buckets = new Map<number, Rect[]>()
      for (const tile of tiles) {
        const prefix = counts[tile.y * width + tile.x]
        if (prefix >= end) continue
        const group = buckets.get(prefix) ?? []
        group.push(tile)
        buckets.set(prefix, group)
      }
      for (const [start, group] of buckets)
        for (let i = 0; i < group.length; i += kernel.batchSize) {
          check()
          const batch = group.slice(i, i + kernel.batchSize)
          kernel.trace(batch, start, end, sums)
          for (const tile of batch) {
            check()
            if (save) await save(tile, end)
            film.paths += (end - start) * tile.width * tile.height
            onProgress?.({ tile: tile.id, count: end, paths: film.paths })
          }
          if (performance.now() >= nextYield) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0))
            nextYield = performance.now() + 24
          }
        }
      check()
      if (!resume) kernel.prefix?.(end, sums)
      from = end
    }
    await kernel.centers(film, check)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (counts[i] !== spp) invalid(x, y)
        variance[i] = spp > 1 ? variance[i] / (spp - 1) : 0
        if (!Number.isFinite(variance[i])) invalid(x, y)
        for (let c = 0; c < 3; c++) finishChannel(film, correction, i, c, spp)
      }
      if (performance.now() >= nextYield) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        check()
        nextYield = performance.now() + 24
      }
    }
    check()
    return film
  } finally {
    writer?.close()
  }
}

/** Apply a shutter once in linear space. Centre metadata must come from an unjittered
 * observation at frame/24, even when the exposure window is shortened at a cut. */
export function combineFilms(
  samples: readonly { film: Film; weight: number }[],
  center?: FilmCenter,
  /** Independent Float64 sum from the production shutter, in sample order. */
  production?: Float64Array,
): Film {
  if (!samples.length || (samples.length > 1 && !center))
    fail('film.center', ['center'], 'Shutter integration requires centre metadata')
  const first = samples[0].film
  const { width, height } = first
  dimensions(width, height)
  const n = width * height
  const aux = center ?? first
  if (aux.depth.length !== n || aux.normal.length !== 3 * n || aux.instance.length !== n)
    fail('film.center', ['center'], 'Incorrect centre metadata dimensions')
  if (Math.abs(samples.reduce((s, p) => s + p.weight, 0) - 1) > 1e-12)
    fail('film.weight', ['shutter'], 'Shutter weights must sum to one')
  const out = allocate(
    width,
    height,
    binaryKey(
      'shutter',
      samples.map(({ film, weight }) => [film.key, weight]),
    ),
  )
  if (production && production.length !== n * 3)
    fail('film.shutter', ['shutter'], 'Incorrect production sum dimensions')
  const correction = new Float64Array(12 * n)
  out.depth.set(aux.depth)
  out.instance.set(aux.instance)
  out.normal.set(aux.normal)
  for (const { film, weight } of samples) {
    if (film.width !== width || film.height !== height || !Number.isFinite(weight) || weight <= 0)
      fail('film.weight', ['shutter'], 'Invalid shutter sample')
    out.paths += film.paths
    out.maxPassError = Math.max(out.maxPassError, film.maxPassError)
    for (let i = 0; i < n; i++) {
      const count = film.counts[i]
      if (!count || out.counts[i] + count > 0xffffffff)
        fail('film.count', ['shutter', i], 'Invalid accumulated count')
      out.counts[i] += count
      out.variance[i] += (weight * weight * film.variance[i]) / count
    }
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) {
        const p = i * 3 + c,
          q = i * 12 + c
        for (let k = 0; k < 3; k++) {
          const name = layers[k]
          const value = weight * film[name][p]
          increment(out[name], p, correction, q + 3 * k, value)
        }
        // The second sum consumes the actual radiance sent to the producer.
        // Preserve both addition errors from the RGB assembly of that exposure.
        const a = film.emission[p],
          b = film.direct[p],
          d = film.indirect[p]
        const ab = a + b
        increment(out.radiance, p, correction, q + 9, weight * film.radiance[p])
        correction[q + 9] += weight * (lost(a, b, ab) + lost(ab, d, ab + d))
      }
    out.maxRoundingError = Math.max(out.maxRoundingError ?? 0, film.maxRoundingError ?? 0)
  }
  // Convert variance of the weighted mean back into the equivalent per-path scale.
  for (let i = 0; i < n; i++) out.variance[i] *= out.counts[i]
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) {
      const p = 3 * i + c
      const sum = out.radiance[p]
      if (production && production[p] !== sum)
        fail(
          'film.shutter',
          ['shutter', p],
          'The production shutter did not integrate the supplied radiance in order',
        )
      finishChannel(out, correction, i, c, 1)
      out.maxRoundingError = Math.max(out.maxRoundingError ?? 0, Math.abs(out.radiance[p] - sum))
    }
  return out
}
