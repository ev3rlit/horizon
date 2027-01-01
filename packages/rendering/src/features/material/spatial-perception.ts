import { observationMath as math } from '../../engine'
import { gradeMaterialVotes, type MaterialVote } from './research-benchmark'
import { patches } from './research-metrics'
import { average, luminance, qDistance, type MaterialCaptures } from './research-samples'

const lamps = ['diffuse', 'directional', 'hdri'] as const
function validate(c: MaterialCaptures) {
  const n = c.width * c.height
  if (
    ![c.width, c.height].every((v) => Number.isInteger(v) && v > 0 && v <= 8192) ||
    (c.mask && c.mask.length !== n) ||
    (c.light !== undefined && !lamps.includes(c.light))
  )
    throw RangeError('capture.layout')
  for (const key of lamps) {
    if (c[key].length !== 3 * n) throw RangeError('capture.shape')
    for (let i = 0; i < n; i++) {
      const m = c.mask?.[i] ?? 1
      if (m !== 0 && m !== 1) throw RangeError('capture.mask')
      if (m)
        for (let j = 3 * i; j < 3 * i + 3; j++)
          if (!(c[key][j] >= 0 && c[key][j] <= 1)) throw RangeError('capture.linear')
    }
  }
}
// Columns are features. M is the mean outer product over complete, equally weighted patches.
function matrix(arrays: readonly number[][]) {
  return arrays.map((x) =>
    arrays.map((y) => {
      let sum = 0
      for (let i = 0; i < x.length; i++) sum += x[i] * y[i]
      return sum / x.length
    }),
  )
}
function compareColumns(a: number[][], b: number[][]) {
  const reference = matrix(a),
    candidate = matrix(b)
  let norm = 0
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < a.length; j++) norm += (reference[i][j] - candidate[i][j]) ** 2
  return {
    gram: { reference, candidate },
    featureDistance: Math.sqrt(norm),
    patchDistance: a.map((column, i) => qDistance(column, b[i])),
  }
}

function structure(
  a: Float64Array,
  b: Float64Array,
  c: MaterialCaptures,
  n: number,
  stride = n,
  weight?: Float64Array,
) {
  const g = { width: n, height: n, values: new Float64Array(n * n), weight }
  const h = { ...g, values: new Float64Array(n * n) }
  let sum = 0,
    count = 0
  for (let y = 0; y <= c.height - n; y += stride) {
    patch: for (let x = 0; x <= c.width - n; x += stride) {
      for (let j = 0; j < n; j++) {
        const start = x + (y + j) * c.width
        if (c.mask) for (let k = start; k < start + n; k++) if (!c.mask[k]) continue patch
        g.values.set(a.subarray(start, start + n), j * n)
        h.values.set(b.subarray(start, start + n), j * n)
      }
      const q = math.pairs(g, h)
      const means = (2 * q.meanX * q.meanY + 0.01 ** 2) / (q.meanX ** 2 + q.meanY ** 2 + 0.01 ** 2)
      const shape = (2 * q.covariance! + 0.03 ** 2) / ((q.xx + q.yy) / q.mass + 0.03 ** 2)
      sum += means * shape
      count++
    }
  }
  return { count, value: count ? sum / count : null }
}

const gaussian = Float64Array.from({ length: 121 }, (_, i) => {
  const x = (i % 11) - 5,
    y = Math.floor(i / 11) - 5
  return Math.exp(-(x * x + y * y) / (2 * 1.5 ** 2))
})

/** Fixed spatial profile for registered display-linear captures. Only complete common windows contribute.
 * Each patch vector contains mean Y and mean absolute Y difference over its 112 interior edges. */
export function materialLocalFeatures(reference: MaterialCaptures, candidate: MaterialCaptures) {
  validate(reference)
  validate(candidate)
  const { width, height, light = 'diffuse' } = reference
  if (
    width !== candidate.width ||
    height !== candidate.height ||
    light !== (candidate.light ?? 'diffuse')
  )
    return { state: 'need', reason: 'registration' } as const
  const mask = Uint8Array.from(
    { length: width * height },
    (_, i) => (reference.mask?.[i] ?? 1) & (candidate.mask?.[i] ?? 1),
  )
  const first = { ...reference, light, mask },
    second = { ...candidate, light, mask }
  const score = structure(
    luminance(reference[light]),
    luminance(candidate[light]),
    first,
    11,
    1,
    gaussian,
  )
  const ssim = { size: 11, sigma: 1.5, stride: 1, ...score } as const
  const a = patches(first, [8]),
    b = patches(second, [8])
  const count = a.luminances.length
  const vectors = (data: typeof a) => data.luminances.map((y, i) => [y, data.gradients[i]] as const)
  const local = count
    ? ({
        size: 8,
        count,
        columns: ['luminance', 'gradient'],
        reference: vectors(a),
        candidate: vectors(b),
        ...compareColumns([a.luminances, a.gradients], [b.luminances, b.gradients]),
      } as const)
    : null
  if (score.value === null || !local)
    return { state: 'need', reason: 'support', light, ssim, patches: local } as const
  return {
    state: 'ok',
    version: 1,
    light,
    ssim: { ...ssim, value: score.value },
    patches: local,
  } as const
}

/** Compare registered linear [0,1] captures under one matched light. Fixed patch features do not predict a viewer's vote. */
export function materialPerception(reference: MaterialCaptures, candidate: MaterialCaptures) {
  validate(reference)
  validate(candidate)
  const { width, height, light = 'diffuse' } = reference
  if (
    width !== candidate.width ||
    height !== candidate.height ||
    light !== (candidate.light ?? 'diffuse')
  )
    return { state: 'need', reason: 'registration' } as const
  for (let i = 0; i < width * height; i++)
    if ((reference.mask?.[i] ?? 1) !== (candidate.mask?.[i] ?? 1))
      return { state: 'need', reason: 'registration' } as const
  const a = luminance(reference[light]),
    b = luminance(candidate[light])
  const scales = []
  for (const size of [16, 32] as const) {
    const x = patches({ ...reference, light }, [size]),
      y = patches({ ...candidate, light }, [size])
    if (!x.luminances.length) return { state: 'need', reason: 'support', size } as const
    const ssim = structure(a, b, reference, size).value!
    scales.push({
      size,
      count: x.luminances.length,
      ...compareColumns(
        [x.luminances, x.contrasts, x.gradients],
        [y.luminances, y.contrasts, y.gradients],
      ),
      ssim,
    })
  }
  return {
    state: 'ok',
    version: 1,
    light,
    scales,
    multiScaleSimilarity: average(scales.map((s) => s.ssim)),
    saliency: { state: 'need', reason: 'attentionModel' },
    perceptualDistance: { state: 'need', reason: 'perceptualModel' },
  } as const
}

export type MaterialVisualEvidence = Readonly<{
  source: 'mock' | 'blind'
  displacement: boolean
  silhouette: boolean
  occlusion: boolean
  grazing: boolean
}>

/** Keep synthetic votes and incomplete displacement evidence out of the independent visual decision. */
export function reviewMaterialAppearance(
  evidence: MaterialVisualEvidence,
  votes: readonly MaterialVote[],
) {
  const panel = gradeMaterialVotes(votes)
  const missing = (['displacement', 'silhouette', 'occlusion', 'grazing'] as const).filter(
    (key) => evidence[key] !== true,
  )
  const status =
    panel.status === 'invalid'
      ? 'invalid'
      : evidence.source !== 'blind' || missing.length
        ? 'incomplete'
        : panel.status
  return { status, missing, panel, source: evidence.source } as const
}
