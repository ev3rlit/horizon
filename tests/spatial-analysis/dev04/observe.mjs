// Fixed scalar/vector summaries. Spatially registered data never cross the producer boundary.
import assert from 'node:assert/strict'
import * as a from 'everlight-engine/observation/analysis'
import { materialSpatialSource, materialPattern } from '@everlight/rendering/material'
const { math } = a
const height = a.input('h', { quantity: 'height', unit: 'm' })
export const request = a.request(
  a.profile({ ...a.contrast().outputs, slope: a.gradient(height, { input: 'roi' }) }),
)
const compiled = a.compile(JSON.parse(JSON.stringify(request)))
assert.ok(compiled.ok)
const sum = (xs) => xs.reduce((x, y) => x + y, 0)
const avg = (xs) => sum(xs) / xs.length
const q = (xs, p) => math.quantile(xs, p, 'linear')
export const lags = [1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64]
export const rules = {
  step: 'm: absolute error of P95-P05 on heights',
  size: 'm: mean absolute error of diameter P10/P50/P90. Height >= own P80, 8-connected, valid boundary, area-equivalent diameter',
  axis: 'TV: magnitude-weighted central gradient of height, x right y down, 12 axial bins over pi',
  pitch:
    'MAE: axial height Pearson autocorrelation at the listed positive lags, x then y. Development proxy for repetition, no inferred pitch when peaks are weak',
  area: 'fraction: absolute error of coverage at height >= 0 m (neutral datum)',
}
function channel(s, k) {
  const b = materialSpatialSource(s, k)
  assert.equal(b.state, 'ok')
  return b.source
}
function measure(key, g, h) {
  const sorted = () => Float64Array.from(g.values).sort()
  switch (key) {
    case 'step': {
      const x = sorted()
      return [q(x, 0.95) - q(x, 0.05)]
    }
    case 'size': {
      const m = materialPattern(h, { kind: 'grains', threshold: q(sorted(), 0.8), connectivity: 8 })
      assert.equal(m.state, 'ok')
      const ds = m.diameterM.sort((x, y) => x - y)
      return [0.1, 0.5, 0.9].map((p) => q(ds, p))
    }
    case 'axis': {
      const { x, y, magnitude } = math.gradient(g, 'valid')
      const ang = Float64Array.from(x.values, (v, i) => Math.atan2(y.values[i], v))
      const { mass } = math.orientation(ang, magnitude.values, 12, true)
      const total = sum(mass)
      if (!total) return null
      return mass.map((m) => m / total)
    }
    case 'pitch': {
      const values = [0, 1].flatMap((d) =>
        lags.map(
          (n) =>
            math.pairs(g, g, d ? [0, g.spacing[1] * n] : [g.spacing[0] * n, 0], 'valid').correlation,
        ),
      )
      return values.some((v) => v === null) ? null : values
    }
    case 'area':
      return [avg(math.threshold(g, 0))]
    default:
      throw Error('unknown metric')
  }
}
export function distance(key, ref, got) {
  if (!ref || !got) return null
  assert.equal(ref.length, got.length)
  const delta = got.map((x, i) => x - ref[i])
  const abs = delta.map(Math.abs)
  assert.ok(abs.every(Number.isFinite))
  return { delta, error: key === 'axis' ? sum(abs) / 2 : avg(abs) }
}
export function gate(e0, e1) {
  if (e0 === null || e1 === null || !(e0 > 0))
    return { improved: false, reason: 'missing or zero denominator' }
  const reduction = e0 - e1
  const epsilon = 2e-6 + 1e-5 * (Math.abs(e0) + Math.abs(e1))
  return {
    reduction,
    fraction: reduction / e0,
    epsilon,
    improved: reduction >= 0.05 * e0 && reduction > epsilon,
  }
}
export async function observe(s, keys) {
  const h = channel(s, 'height')
  const { width, height, extentM, color, roughness } = s.samples
  const roi = [
    [0, 0],
    [width, height],
  ]
  const l = h.pin()
  let grid
  try {
    const { values, validity } = l.read(roi)
    assert.equal(
      validity.every((v) => v === 1),
      true,
    )
    grid = { width, height, spacing: h.context.step, values: Float64Array.from(values) }
    l.check()
  } finally {
    l.release()
  }
  const execution = await a.execute(compiled.value, { h, v: channel(s, 'luminance'), roi })
  assert.ok(execution.ok)
  const features = a.unpack(JSON.parse(JSON.stringify(a.pack(execution.value)))).features
  const tone = [0, 1, 2].map((i) =>
    math.moments({ ...grid, values: Float64Array.from(roughness, (_, k) => color[k * 3 + i]) }),
  )
  const summary = {
    rgb: tone.map((t) => t.mean),
    rgbSD: tone.map((t) => Math.sqrt(t.variance)),
    roughness: math.moments({ ...grid, values: roughness }).mean,
    slope: features.slope.value ?? null,
    highMinusLowY: features.contrast.value ?? null,
  }
  const signals = Object.fromEntries(keys.map((k) => [k, measure(k, grid, h)]))
  // Distinct from the pitch score. Do not invent a period for a noisy or flat signal.
  if (keys.includes('pitch')) summary.firstPeakM = math.periodicity(grid)
  return { extentM, signals, summary }
}
export function rows(key, reference, candidate) {
  const ref = reference.signals[key],
    value = candidate.signals[key]
  return {
    metric: key,
    rule: rules[key],
    ...(key === 'pitch' && { lags }),
    reference: ref,
    candidate: value,
    ...distance(key, ref, value),
    targetAppearance: reference.summary,
    appearance: candidate.summary,
  }
}
