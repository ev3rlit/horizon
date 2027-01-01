import { weightAt, validate, type Grid, type Point2 } from './grid.js'
import { entropy } from './distribution.js'

function radix2(size: number) {
  if (!Number.isInteger(size) || size < 1 || size > 2 ** 30 || size & (size - 1))
    throw RangeError('fourier.length')
  const bits = Math.log2(size)
  const reversed = Uint32Array.from({ length: size }, (_, i) => {
    let value = 0
    for (let b = 0; b < bits; b++) value |= ((i >> b) & 1) << (bits - 1 - b)
    return value
  })
  const turns = Float64Array.from({ length: size }, (_, i) => {
    const angle = (2 * Math.PI * (i >> 1)) / size
    return i & 1 ? Math.sin(angle) : Math.cos(angle)
  })
  const line = new Float64Array(size * 2)
  /** Radix 2, decimation in time. */
  const run = (data: Float64Array, start: number, step: number) => {
    let any = false
    for (let i = 0; i < size; i++) {
      const from = (start + reversed[i] * step) * 2
      line[2 * i] = data[from]
      line[2 * i + 1] = data[from + 1]
      any ||= data[from] !== 0 || data[from + 1] !== 0
    }
    if (!any) return
    for (let span = 1; span < size; span *= 2) {
      const skip = size / span
      for (let j = 0; j < span; j++) {
        const [c, s] = [turns[j * skip], turns[j * skip + 1]]
        for (let i = j; i < size; i += 2 * span) {
          const [a, b] = [2 * i, 2 * (i + span)]
          const re = line[b] * c - line[b + 1] * s
          const im = line[b] * s + line[b + 1] * c
          line[b] = line[a] - re
          line[b + 1] = line[a + 1] - im
          line[a] += re
          line[a + 1] += im
        }
      }
    }
    for (let i = 0; i < size; i++) {
      const to = (start + i * step) * 2
      data[to] = line[2 * i]
      data[to + 1] = line[2 * i + 1]
    }
  }

  return run
}
/** Unnormalized complex transform. Input and output interleave real and imaginary components. */
export function createFourier(width: number, height = width) {
  const row = radix2(width),
    column = width === height ? row : radix2(height)
  function conjugate(data: Float64Array) {
    for (let i = 1; i < data.length; i += 2) data[i] = -data[i]
  }
  function inverse(data: Float64Array) {
    if (data.length !== width * height * 2) throw RangeError('fourier.shape')
    for (let j = 0; j < height; j++) row(data, j * width, 1)
    for (let i = 0; i < width; i++) column(data, i, width)
  }
  function forward(data: Float64Array) {
    if (data.length !== width * height * 2) throw RangeError('fourier.shape')
    conjugate(data)
    inverse(data)
    conjugate(data)
  }
  return { forward, inverse }
}
export function logSlope(xs: readonly number[], ys: readonly number[]) {
  let x = 0,
    y = 0,
    xx = 0,
    xy = 0,
    n = 0
  for (let i = 0; i < xs.length; i++) {
    if (!(xs[i] > 0 && ys[i] > 0)) continue
    const u = Math.log(xs[i]),
      v = Math.log(ys[i])
    n++
    xx += ((u - x) * (u - x) * (n - 1)) / n
    xy += ((u - x) * (v - y) * (n - 1)) / n
    x += (u - x) / n
    y += (v - y) / n
  }
  return xx > 0 ? xy / xx : null
}
export function frequencyAt(k: number, width: number, height: number, spacing: Point2 = [1, 1]): Point2 {
  const u = k % width,
    v = Math.floor(k / width)
  const x = u > width / 2 || (u === width / 2 && v > height / 2) ? u - width : u
  const y = v > height / 2 || (v === height / 2 && u > width / 2) ? v - height : v
  return [x / width / spacing[0], y / height / spacing[1]]
}
export function spectrum(g: Grid, window: 'rectangle' | 'hann' = 'rectangle') {
  const n = validate(g),
    { width, height, spacing = [1, 1] } = g
  if (window !== 'rectangle' && window !== 'hann') throw RangeError('fourier.window')
  const transform = createFourier(width, height)
  let mean = 0
  for (let i = 0; i < n; i++) {
    if (!weightAt(g, i)) throw RangeError('fourier.incomplete')
    if (weightAt(g, i) !== weightAt(g, 0)) throw RangeError('fourier.weight')
    mean += (g.values[i] - g.values[0]) / n
  }
  mean += g.values[0]
  const coefficients = new Float64Array(2 * n)
  const tap = (i: number, m: number) =>
    window === 'rectangle' || m === 1 ? 1 : 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (m - 1))
  let correction = 0,
    variance = 0
  for (let i = 0; i < n; i++) {
    const v = g.values[i] - mean,
      w = tap(i % width, width) * tap(Math.floor(i / width), height)
    correction += (w * w) / n
    variance += (v * v) / n
    coefficients[i * 2] = w * v
  }
  if (!correction) throw RangeError('fourier.emptyWindow')
  transform.forward(coefficients)
  const power = new Float64Array(n)
  const base = 1 / Math.max(width * spacing[0], height * spacing[1])
  const bands: number[] = [],
    radial: number[] = [],
    counts: number[] = [],
    directional = [0, 0, 0, 0]
  let peak = 0,
    c = 0,
    s = 0,
    total = 0
  for (let k = 1; k < n; k++) {
    const [x, y] = frequencyAt(k, width, height, spacing)
    const theta = Math.atan2(y, x)
    const octave = Math.max(0, Math.floor(Math.log2(Math.hypot(x, y) / base)))
    if (!Number.isFinite(octave)) throw RangeError('fourier.range')
    const direction = (Math.round((theta * 4) / Math.PI) + 4) % 4
    while (radial.length <= octave) {
      radial.push(0)
      counts.push(0)
      bands.push(0, 0, 0, 0)
    }
    const p = (coefficients[2 * k] ** 2 + coefficients[2 * k + 1] ** 2) / (n * n * correction)
    power[k] = p
    peak = Math.max(peak, p)
    c += Math.cos(2 * theta) * p
    s += Math.sin(2 * theta) * p
    total += p
    bands[4 * octave + direction] += p
    directional[direction] += p
    radial[octave] += p
    counts[octave]++
  }
  const peaks: Point2[] = []
  if (peak)
    for (let k = 1; k < n; k++)
      if (peak - power[k] <= peak * 1e-12) peaks.push(frequencyAt(k, width, height, spacing))
  const centers = radial.map((_, i) => base * 2 ** (i + 0.5)),
    modeMean = radial.map((x, i) => (counts[i] ? x / counts[i] : 0))
  const nyquist: Point2 = [0.5 / spacing[0], 0.5 / spacing[1]]
  return {
    width,
    height,
    mean,
    variance,
    window,
    correction,
    coefficients,
    power,
    peaks,
    nyquist,
    bands,
    radial,
    counts,
    centers,
    modeMean,
    directional,
    slope: logSlope(centers, modeMean),
    entropy: entropy(power),
    anisotropy: total ? Math.hypot(c, s) / total : null,
    dominant: Math.hypot(c, s) > total * 1e-12 ? (Math.atan2(s, c) / 2 + Math.PI) % Math.PI : null,
  }
}

/** Relative L1 power discrepancy. Directional band residuals retain the sign. */
export function spectralDistance(
  reference: ReturnType<typeof spectrum>,
  candidate: ReturnType<typeof spectrum>,
) {
  if (
    reference.width !== candidate.width ||
    reference.height !== candidate.height ||
    reference.window !== candidate.window ||
    reference.nyquist.some((f, i) => f !== candidate.nyquist[i])
  )
    throw RangeError('fourier.support')
  const delta = reference.bands.map((v, i) => candidate.bands[i] - v)
  const absolute = delta.reduce((s, v) => s + Math.abs(v), 0)
  const total = reference.bands.reduce((s, v) => s + v, 0)
  return { delta, absolute, relative: total ? absolute / total : null }
}

/** Query a signed mode without silently aliasing frequencies above Nyquist. */
export function mode(s: ReturnType<typeof spectrum>, frequency: Point2) {
  const [u, v] = frequency.map((f, i) => ((f / s.nyquist[i]) * (i ? s.height : s.width)) / 2)
  if (![u, v].every(Number.isFinite)) throw RangeError('fourier.frequency')
  if (Math.abs(u) > s.width / 2 || Math.abs(v) > s.height / 2)
    return { status: 'need', reason: 'resolution' } as const
  if (![u, v].every((x) => Math.abs(x - Math.round(x)) <= 1e-10))
    return { status: 'need', reason: 'extent' } as const
  const i = ((Math.round(u) + s.width) % s.width) + ((Math.round(v) + s.height) % s.height) * s.width
  const re = s.coefficients[2 * i],
    im = s.coefficients[2 * i + 1]
  return {
    status: 'measured',
    power: s.power[i],
    phase: re || im ? Math.atan2(im, re) : null,
    re,
    im,
  } as const
}
