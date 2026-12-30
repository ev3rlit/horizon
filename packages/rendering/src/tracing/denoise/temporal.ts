import { fail } from '../../ir/fault'
import type { RawFilm } from '../types'

/** A new, unpublished history. The view owns its lifetime and must discard on cuts and seeks.
 * All layers precede spatial filtering. Length counts frames, never paths. */
export type History = Pick<
  RawFilm,
  'width' | 'height' | 'depth' | 'normal' | 'instance' | 'material' | 'emission' | 'direct' | 'indirect'
> & {
  length: Uint8Array
  secondDirect: Float32Array
  secondIndirect: Float32Array
  resolved?: { direct: Float32Array; indirect: Float32Array; age: Uint8Array; iterations: number }
  frames: number
  nativeResolve?: boolean
}

export type Restoration = {
  iterations?: number
  frames?: number
  history?: History
  /** Nonzero rejects the previous frame, including reflected light outside the emissive surface. */
  reactive?: Uint8Array
  /** Last camera's distance to the reprojected surface in m. Defaults to the current distance. */
  expectedDepth?: Float32Array
  /** Identical scene inputs, camera and time. Subpixel jitter can still vary between frames. */
  stationary?: boolean
  /** Limit the one temporal contribution near a visibility discontinuity. */
  nativeResolve?: boolean
}

export const correspondence = {
  absoluteDepth: 0.001,
  relativeDepth: 0.01,
  normal: 0.95,
  support: 0.999,
  edgeAge: 2,
}

export type Layers = Pick<RawFilm, 'direct' | 'indirect' | 'varianceDirect' | 'varianceIndirect'>
export const luminance = (rgb: Float32Array, c: number) =>
  rgb[c] * 0.2126 + rgb[c + 1] * 0.7152 + rgb[c + 2] * 0.0722

function validate(raw: RawFilm, options: Restoration) {
  const size = raw.width * raw.height
  const { frames, iterations, expectedDepth, reactive } = options
  for (const [name, value, max] of [
    ['frames', frames, 32],
    ['iterations', iterations, 5],
  ] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > max))
      fail('trace.policy', ['output', name], 'Invalid reconstruction budget', { value, max })
  }
  function requireGuide(name: string, data: ArrayLike<number> | undefined, channels = 1) {
    if (data?.length !== size * channels)
      fail('trace.guide', ['output', 'guides', name], 'Missing or incomplete reconstruction channel', {
        size,
        channels,
      })
  }
  if (options.nativeResolve && !frames)
    fail('trace.policy', ['output', 'nativeResolve'], 'Native resolve needs temporal reconstruction')
  if (frames) requireGuide('motion', raw.motion, 2)
  if (expectedDepth) requireGuide('expectedDepth', expectedDepth)
  if (reactive) requireGuide('reactive', reactive)
  for (const name of ['direct', 'indirect', 'emission'] as const) requireGuide(name, raw[name], 3)
  if (frames || iterations) {
    for (const name of [
      'varianceDirect',
      'varianceIndirect',
      'depth',
      'instance',
      'material',
      'roughness',
    ] as const)
      requireGuide(name, raw[name])
    requireGuide('normal', raw.normal, 3)
    requireGuide('albedo', raw.albedo, 3)
  }
}

function sameSurface(f: RawFilm, i: number, prev: History | RawFilm, j: number, expected: number) {
  if (f.instance[i] < 0 || f.instance[i] !== prev.instance[j] || f.material[i] !== prev.material[j])
    return false
  if (!(
    expected > 0 &&
    Math.abs(prev.depth[j] - expected) <=
      Math.max(correspondence.absoluteDepth, expected * correspondence.relativeDepth)
  ))
    return false
  const a = 3 * i,
    b = 3 * j
  return (
    f.normal[a] * prev.normal[b] +
      f.normal[a + 1] * prev.normal[b + 1] +
      f.normal[a + 2] * prev.normal[b + 2] >=
    correspondence.normal
  )
}

function edge(f: RawFilm, i: number) {
  const x = i % f.width,
    y = Math.floor(i / f.width)
  for (let v = Math.max(y - 1, 0); v <= Math.min(y + 1, f.height - 1); v++)
    for (let u = Math.max(x - 1, 0); u <= Math.min(x + 1, f.width - 1); u++) {
      const j = v * f.width + u
      if (i !== j && !sameSurface(f, i, f, j, f.depth[i])) return true
    }
  return false
}

/** Renormalize compatible bilinear taps and return their weighted history length. */
function gather(
  f: RawFilm,
  i: number,
  previous: History,
  expected: number,
  taps: Int32Array,
  weights: Float64Array,
  stationary: boolean,
  nativeResolve: boolean,
) {
  const x = (i % f.width) + f.motion![2 * i],
    y = Math.floor(i / f.width) + f.motion![2 * i + 1]
  if (!(x >= 0 && y >= 0 && x <= f.width - 1 && y <= f.height - 1)) return 0
  const bx = Math.floor(x),
    by = Math.floor(y)
  let total = 0,
    age = 0
  for (let k = 0; k < 4; k++) {
    const u = bx + (k & 1),
      v = by + (k >> 1),
      j = v * f.width + u
    const w = (1 - Math.abs(x - u)) * (1 - Math.abs(y - v))
    weights[k] = 0
    if (w <= 0 || !sameSurface(f, i, previous, j, expected)) continue
    const a = i * 3,
      b = j * 3
    if (
      (!stationary || nativeResolve) &&
      (f.emission[a] !== previous.emission[b] ||
        f.emission[a + 1] !== previous.emission[b + 1] ||
        f.emission[a + 2] !== previous.emission[b + 2])
    )
      continue
    taps[k] = j
    weights[k] = w
    total += w
    age += w * previous.length[j]
  }
  if (total === 0) return 0
  for (let k = 0; k < 4; k++) weights[k] /= total
  const older = Math.max(1, Math.round(age / total))
  if (nativeResolve && older >= correspondence.edgeAge && (total < correspondence.support || edge(f, i)))
    return correspondence.edgeAge - 1
  return older
}

// One path supplies no variance estimate. Borrow only samples on the same surface.
// Local moments also bound changes in the reflected luminance of a moving light.
function estimate(
  f: RawFilm,
  i: number,
  rgb: Float32Array,
  variance: Float32Array,
  prev: Float32Array | undefined,
  previousSecond: Float32Array | undefined,
  second: Float32Array | undefined,
  output: Float32Array,
  noise: Float32Array,
  h: number,
  taps: Int32Array,
  weights: Float64Array,
  stationary: boolean,
) {
  const c = i * 3,
    y = luminance(rgb, c)
  let localMean = y,
    localM2 = 0,
    count = 1,
    repeatX = true,
    repeatY = true
  if (f.spp === 1 || h > 1) {
    const x0 = i % f.width,
      y0 = Math.floor(i / f.width)
    for (let yy = Math.max(y0 - 1, 0); yy <= Math.min(y0 + 1, f.height - 1); yy++) {
      for (let xx = Math.max(x0 - 1, 0); xx <= Math.min(x0 + 1, f.width - 1); xx++) {
        const j = yy * f.width + xx
        if (j === i || !sameSurface(f, i, f, j, f.depth[i])) continue
        const sample = luminance(rgb, j * 3),
          d = sample - localMean
        if (xx !== x0 && sample !== luminance(rgb, 3 * (yy * f.width + x0))) repeatX = false
        if (yy !== y0 && sample !== luminance(rgb, 3 * (y0 * f.width + xx))) repeatY = false
        localMean += d / ++count
        localM2 += d * (sample - localMean)
      }
    }
  }
  const localVariance = count > 1 ? localM2 / (count - 1) : 0
  // If adjacent rows or columns repeat exactly, a deterministic light
  // discontinuity would otherwise be mistaken for one-path stochastic noise.
  const coherent = count >= 4 && (repeatX || repeatY)
  const single = f.spp === 1 ? (coherent ? 0 : localVariance) : variance[i]
  if (h === 1) {
    output[c] = rgb[c]
    output[c + 1] = rgb[c + 1]
    output[c + 2] = rgb[c + 2]
    noise[i] = single
    if (second) second[i] = y * y
    return
  }
  let r = 0,
    g = 0,
    b = 0,
    priorSecond = 0
  for (let k = 0; k < 4; k++) {
    const j = taps[k],
      w = weights[k]
    if (!w) continue
    r += prev![j * 3] * w
    g += prev![j * 3 + 1] * w
    b += prev![j * 3 + 2] * w
    priorSecond += previousSecond![j] * w
  }
  const priorY = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const radius = 3 * Math.sqrt(localVariance)
  // Saturate excessive brightness without changing hue. Isolated pixels have
  // no support for a neighbourhood estimate, so trust their geometric match.
  const scale =
    !stationary && count > 1 && priorY > localMean + radius && priorY > 0
      ? (localMean + radius) / priorY
      : 1
  const a = 1 / h,
    keep = 1 - a
  output[c] = r * scale * keep + rgb[c] * a
  output[c + 1] = g * scale * keep + rgb[c + 1] * a
  output[c + 2] = b * scale * keep + rgb[c + 2] * a
  const mean = luminance(output, c)
  const square = (second![i] = priorSecond * scale * scale * keep + y * y * a)
  const fromTime = Math.max(0, square - mean * mean) / (h - 1)
  noise[i] = h < 4 ? Math.max(fromTime, single / h) : fromTime
}

/** Reproject into new storage without changing the previously published view. */
export function prepare(raw: RawFilm, options: Restoration): Layers & { history?: History } {
  validate(raw, options)
  const {
    frames,
    history: prev,
    expectedDepth,
    reactive,
    stationary = false,
    nativeResolve = false,
  } = options
  const { width, height } = raw,
    size = width * height
  const current = {
    direct: raw.direct,
    indirect: raw.indirect,
    varianceDirect: raw.varianceDirect,
    varianceIndirect: raw.varianceIndirect,
  }
  if (!frames && (!options.iterations || raw.spp !== 1)) return current
  const direct = new Float32Array(size * 3),
    indirect = new Float32Array(size * 3)
  const varianceDirect = new Float32Array(size),
    varianceIndirect = new Float32Array(size)
  const history: History | undefined = frames
    ? {
        width,
        height,
        frames,
        ...(nativeResolve && { nativeResolve }),
        direct,
        indirect,
        depth: raw.depth.slice(),
        normal: raw.normal.slice(),
        instance: raw.instance.slice(),
        material: raw.material.slice(),
        emission: raw.emission.slice(),
        secondDirect: new Float32Array(size),
        secondIndirect: new Float32Array(size),
        length: new Uint8Array(size),
      }
    : undefined
  const prior =
    prev?.width === width &&
    prev.height === height &&
    prev.frames === frames &&
    !!prev.nativeResolve === nativeResolve
      ? prev
      : undefined
  const taps = new Int32Array(4),
    weights = new Float64Array(4)
  for (let i = 0; i < size; i++) {
    const older =
      frames && frames > 1 && prior && !reactive?.[i]
        ? gather(
            raw,
            i,
            prior,
            (expectedDepth ?? raw.depth)[i],
            taps,
            weights,
            stationary,
            nativeResolve,
          )
        : 0
    const h = Math.min(1 + older, frames ?? 1)
    if (history) history.length[i] = h
    estimate(
      raw,
      i,
      raw.direct,
      raw.varianceDirect,
      prior?.direct,
      prior?.secondDirect,
      history?.secondDirect,
      direct,
      varianceDirect,
      h,
      taps,
      weights,
      stationary,
    )
    estimate(
      raw,
      i,
      raw.indirect,
      raw.varianceIndirect,
      prior?.indirect,
      prior?.secondIndirect,
      history?.secondIndirect,
      indirect,
      varianceIndirect,
      h,
      taps,
      weights,
      stationary,
    )
  }
  return { direct, indirect, varianceDirect, varianceIndirect, history }
}
