import {
  applyMaterialCalibration,
  fitMaterial,
  type MaterialSampleSet,
  type MaterialCalibration,
} from '@everlight/rendering/material'
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const compact = (x: number) => Number(x.toPrecision(7))
function knots(ramp: MaterialCalibration['luminance']) {
  // Keep up to nine evenly spaced order statistics. Preserve both tails for edits.
  const keep = ramp.filter((_, i) => !(i % 2) || i === ramp.length - 1)
  const values: [number, number][] = []
  for (const [x, y] of keep)
    if (!values.length || compact(x) - values.at(-1)![0] > 1e-5) values.push([compact(x), compact(y)])
  if (values.length < 2)
    return [
      [0, 0],
      [1, 1],
    ] as const
  if (values[0][0] > 0.001) values.unshift([0, 0])
  if (values.at(-1)![0] < 0.999) values.push([1, 1])
  return values
}
export function identityVector(set: MaterialSampleSet, alpha: ArrayLike<number>) {
  const lum = (i: number) =>
    set.color[i * 3] * 0.2126 + set.color[i * 3 + 1] * 0.7152 + set.color[i * 3 + 2] * 0.0722
  const order = Array.from({ length: set.roughness.length }, (_, i) => i)
    .filter((i) => alpha[i] > 0)
    .sort((a, b) => lum(a) - lum(b))
  if (!order.length) return null
  const center = order.slice(Math.floor(0.42 * order.length), Math.ceil(0.58 * order.length))
  return [
    ...[0, 1, 2].map((c) => center.reduce((s, i) => s + set.color[3 * i + c], 0) / center.length),
    order.reduce((s, i) => s + set.roughness[i], 0) / order.length,
  ]
}
// Fit only non-spatial coefficients. Anchor the albedo center on the original, frozen 24²
// development check. The other quantiles come from the full 128² band. No peer is read.
export function fitFinish(
  ref: MaterialSampleSet,
  g: MaterialSampleSet,
  fine: MaterialSampleSet,
  alpha: ArrayLike<number>,
  target: number[],
): MaterialCalibration {
  const raw = fitMaterial(ref, g)
  let fit: MaterialCalibration = {
    luminance: knots(raw.luminance),
    roughness: knots(raw.roughness),
    saturation: compact(clamp(raw.saturation, 0.32, 2.6)),
    gains: [1, 1, 1],
    warnings: [],
  }
  const values = identityVector(applyMaterialCalibration(fine, fit), alpha)
  if (!values) return fit
  const gains = [0, 1, 2].map((i) =>
    compact(clamp(target[i] / Math.max(values[i], 0.0001), 0.3, 3)),
  ) as [number, number, number]
  // A uniform quantile shift keeps the order of highlights; preserve the response to user edits.
  const offset = clamp(target[3] - values[3], -0.2, 0.2)
  const roughness = fit.roughness.map(([x, y]) => [x, compact(clamp(y + offset))] as const)
  return { ...fit, gains, roughness }
}
