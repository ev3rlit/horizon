import { fault } from '../../ir/fault'

type Samples = ArrayLike<number>
type Grid = Readonly<{ width: number; height: number }>

/** Matched display-linear RGB triples from the three lighting presets; mask zero excludes background. */
export type MaterialCaptures = Grid &
  Readonly<{
    diffuse: Samples
    directional: Samples
    hdri: Samples
    mask?: Samples
    light?: 'diffuse' | 'directional' | 'hdri'
  }>

/** Linear RGB, unit GL tangent normals and physical heights in metres on one registered rectangle.
 * Supply resolutionM only when the absolute height datum and measurement precision are verified. */
export type MaterialSampleSet = Grid &
  Readonly<{
    extentM: readonly [number, number]
    color: Samples
    roughness: Samples
    normal?: Samples
    heightM?: Samples
    metallic?: Samples
    resolutionM?: number
    captures?: MaterialCaptures
  }>

function grid({ width, height }: Grid) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 8192 ** 2
  )
    throw fault(
      'materialGrid',
      ['width', 'height'],
      'Expected a positive grid of at most 8192² samples.',
    )
  return width * height
}

const validate = (field: string, data: Samples, n: number, min = 0, max = 1) => {
  if (!data || data.length !== n)
    throw fault('materialChannel', [field], 'Incomplete channel.', { expected: n, actual: data?.length })
  for (let i = 0; i < n; i++) {
    const x = data[i]
    if (!Number.isFinite(x) || x < min || x > max)
      throw fault('materialValue', [field, i], 'Non-finite or out-of-range value.')
  }
}

export function checkSamples(set: MaterialSampleSet) {
  const n = grid(set)
  if (set.extentM?.length !== 2 || set.extentM.some((x) => !Number.isFinite(x) || x <= 0))
    throw fault('materialDomain', ['extentM'], 'Physical dimensions are required in metres.')
  validate('color', set.color, 3 * n)
  validate('roughness', set.roughness, n)
  if (set.metallic) validate('metallic', set.metallic, n)
  if (set.normal) {
    validate('normal', set.normal, 3 * n, -1, 1)
    for (let i = 0; i < 3 * n; i += 3) {
      const norm = Math.hypot(set.normal[i], set.normal[i + 1], set.normal[i + 2])
      if (Math.abs(norm - 1) > 0.02 || set.normal[i + 2] < 0)
        throw fault(
          'materialNormal',
          ['normal', i / 3],
          'Expected a unit normal on the upper hemisphere.',
        )
    }
  }
  if (set.heightM) validate('heightM', set.heightM, n, -Infinity, Infinity)
  if (set.resolutionM !== undefined && (!(set.resolutionM > 0) || !Number.isFinite(set.resolutionM)))
    throw fault('materialUnit', ['resolutionM'], 'Height resolution must be positive.')
  if (set.captures) {
    const m = grid(set.captures)
    for (const key of ['diffuse', 'directional', 'hdri'] as const)
      validate(key, set.captures[key], 3 * m)
    if (set.captures.mask) validate('mask', set.captures.mask, m)
  }
}

export function average(values: Samples) {
  let sum = 0
  for (let i = 0; i < values.length; i++) sum += values[i]
  return sum / values.length
}

export function channel(data: Samples, c: number) {
  return Float64Array.from({ length: data.length / 3 }, (_, i) => data[3 * i + c])
}

export function luminance(data: Samples) {
  return Float64Array.from(
    { length: data.length / 3 },
    (_, i) => 0.2126 * data[3 * i] + 0.7152 * data[3 * i + 1] + 0.0722 * data[3 * i + 2],
  )
}

export function quantile(sorted: Samples, p: number) {
  const pos = p * (sorted.length - 1)
  const lo = Math.floor(pos)
  return sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo)
}

export function qDistance(a: Samples, b: Samples) {
  const x = Float64Array.from(a).sort(),
    y = Float64Array.from(b).sort()
  let sum = 0
  for (let i = 1; i <= 19; i++) sum += Math.abs(quantile(x, i / 20) - quantile(y, i / 20))
  return sum / 19
}

// Box integral over each target cell. Opposite ends are never duplicated as in an endpoint grid.
function align(set: MaterialSampleSet, width: number, height: number): MaterialSampleSet {
  const sx = set.width / width,
    sy = set.height / height
  if (sx === 1 && sy === 1) return set
  function resize(data: Samples, stride = 1) {
    const out = new Float64Array(width * height * stride)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * stride
        const endX = Math.min((x + 1) * sx, set.width),
          endY = Math.min((y + 1) * sy, set.height)
        for (let j = Math.floor(y * sy); j < endY; j++)
          for (let i = Math.floor(x * sx); i < endX; i++) {
            const weight =
              ((Math.min(endX, i + 1) - Math.max(x * sx, i)) *
                (Math.min(endY, j + 1) - Math.max(y * sy, j))) /
              (sx * sy)
            for (let k = 0; k < stride; k++)
              out[offset + k] += weight * data[(j * set.width + i) * stride + k]
          }
      }
    return out
  }
  const normal = set.normal && resize(set.normal, 3)
  if (normal)
    for (let i = 0; i < normal.length; i += 3) {
      const length = Math.hypot(normal[i], normal[i + 1], normal[i + 2])
      if (length < 1e-12)
        throw fault(
          'materialNormal',
          ['normal', i / 3],
          'Normal directions cancelled during resampling.',
        )
      for (let k = 0; k < 3; k++) normal[i + k] /= length
    }
  return {
    ...set,
    width,
    height,
    normal,
    color: resize(set.color, 3),
    roughness: resize(set.roughness),
    metallic: set.metallic && resize(set.metallic),
    heightM: set.heightM && resize(set.heightM),
  }
}

export function commonGrid(reference: MaterialSampleSet, candidate: MaterialSampleSet) {
  checkSamples(reference)
  checkSamples(candidate)
  if (reference.extentM.some((v, i) => Math.abs(v - candidate.extentM[i]) > v * 1e-6))
    throw fault('materialDomain', ['extentM'], 'Cannot compare different physical extents.')
  const w = Math.min(reference.width, candidate.width),
    h = Math.min(reference.height, candidate.height)
  return [align(reference, w, h), align(candidate, w, h)] as const
}

type Ramp = readonly (readonly [number, number])[]
/** Scan-independent, serializable transfer curves. No sample positions or images are stored. */
export type MaterialCalibration = Readonly<{
  luminance: Ramp
  roughness: Ramp
  saturation: number
  gains: readonly [number, number, number]
  warnings: readonly string[]
}>

function fitCurve(ref: Samples, source: Samples, warnings: string[], name: string) {
  const x = Float64Array.from(source).sort(),
    y = Float64Array.from(ref).sort()
  const groups = new Map<number, number[]>()
  for (let i = 0; i <= 16; i++) {
    const key = quantile(x, i / 16),
      values = groups.get(key) ?? []
    values.push(quantile(y, i / 16))
    groups.set(key, values)
  }
  if (groups.size === 1) warnings.push(name + '.constant')
  return [...groups].map(([value, targets]) => [value, quantile(targets, 0.5)] as const)
}

function lookup(x: number, ramp: Ramp) {
  if (x <= ramp[0][0]) return ramp[0][1]
  for (let j = 1; j < ramp.length; j++) {
    const [x0, y0] = ramp[j - 1],
      [x1, y1] = ramp[j]
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)
  }
  return ramp[ramp.length - 1][1]
}
function saturation(rgb: Samples) {
  let sum = 0
  for (let i = 0; i < rgb.length; i += 3)
    sum += Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) - Math.min(rgb[i], rgb[i + 1], rgb[i + 2])
  return sum / (rgb.length / 3)
}

function recolor(source: Samples, ramp: Ramp, saturation: number) {
  const l = luminance(source),
    color = new Float64Array(source.length)
  for (let i = 0; i < l.length; i++) {
    const target = lookup(l[i], ramp)
    for (let k = 0; k < 3; k++) color[3 * i + k] = target + saturation * (source[3 * i + k] - l[i])
  }
  return color
}

/** Fits a 17-knot monotone transfer on registered samples, without changing any surface geometry. */
export function fitMaterial(
  reference: MaterialSampleSet,
  candidate: MaterialSampleSet,
): MaterialCalibration {
  const [a, b] = commonGrid(reference, candidate)
  const warnings: string[] = []
  function ratio(num: number, den: number, name: string) {
    if (den > 1e-12) return num / den
    warnings.push(name + '.zero')
    return 1
  }
  const curve = fitCurve(luminance(a.color), luminance(b.color), warnings, 'luminance')
  const roughness = fitCurve(a.roughness, b.roughness, warnings, 'roughness')
  const sat = ratio(saturation(a.color), saturation(b.color), 'saturation')
  const rgb = recolor(b.color, curve, sat)
  const gain = (i: number) => ratio(average(channel(a.color, i)), average(channel(rgb, i)), 'rgb' + i)
  return { luminance: curve, roughness, saturation: sat, gains: [gain(0), gain(1), gain(2)], warnings }
}

export function checkCalibration(calibration: MaterialCalibration) {
  const { gains, saturation: scale } = calibration
  for (const key of ['luminance', 'roughness'] as const) {
    const ramp = calibration[key]
    if (
      !ramp.length ||
      ramp.length > 17 ||
      ramp.some(
        ([x, y], i) =>
          !(x >= 0 && x <= 1 && y >= 0 && y <= 1) ||
          (i > 0 && (x <= ramp[i - 1][0] || y < ramp[i - 1][1])),
      )
    )
      throw fault(
        'materialCurve',
        [key],
        'Expected 1–17 strictly increasing inputs and nondecreasing outputs.',
      )
  }
  if (gains.length !== 3 || [scale, ...gains].some((x) => !Number.isFinite(x) || x < 0))
    throw fault('materialCurve', ['gains'], 'Expected finite nonnegative coefficients.')
}

/** Applies a frozen calibration. Captures must be rendered again because the material changed. */
export function applyMaterialCalibration(
  candidate: MaterialSampleSet,
  calibration: MaterialCalibration,
): MaterialSampleSet {
  checkSamples(candidate)
  checkCalibration(calibration)
  const { gains, saturation: scale } = calibration
  const rgb = recolor(candidate.color, calibration.luminance, scale)
  const color = Float32Array.from(rgb, (x, i) => Math.max(0, Math.min(1, x * gains[i % 3])))
  const roughness = Float32Array.from(candidate.roughness, (x) => lookup(x, calibration.roughness))
  return { ...candidate, color, roughness, captures: undefined }
}

/** Integrate a full chart onto a coarser grid in linear space. This cannot invent reference detail. */
export function resampleMaterial(
  samples: MaterialSampleSet,
  width: number,
  height: number,
): MaterialSampleSet {
  checkSamples(samples)
  grid({ width, height })
  if (width > samples.width || height > samples.height)
    throw fault('materialGrid', [], 'Do not upsample a reference.')
  return align(samples, width, height)
}
