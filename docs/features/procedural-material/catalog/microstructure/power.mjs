// Numeric fits of proposals 4 and 5. Measure the three coefficients of
// an existing colour ramp once per unit band. No graph, id or target data
// is involved in this part of the fit.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { read } from '../improvement/reference.mjs'
import { fixed } from '../improvement/structure.mjs'
import { clamp, points, project } from './fit.mjs'
import { localEnergy, refine } from './calibrate.mjs'

const dot = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const sq = (x) => x * x
const sum = (a) => a.reduce((x, y) => x + y, 0)
const safe = (n) => Math.max(1e-13, n)
const range = (n) => Array.from({ length: n }, (_, j) => j)

export function rampMoments(data, width, fade) {
  const n = data.length / 3
  const coefficients = Array.from({ length: 3 }, () => new Float64Array(n))
  for (let k = 0; k < n; k++) {
    // Unit response is sampled without a zone. Use the nominal gain of the
    // measured envelope, bounded by the graph's 0.82 and 1.06 end points.
    const x = clamp(0.94 * data[k * 3], -1, 1)
    const amount = fade ? clamp(Math.abs(x) / fade) : 1
    coefficients[0][k] = amount
    coefficients[1][k] = Math.min(x, 0) * amount
    coefficients[2][k] = Math.max(x, 0) * amount
  }
  const means = coefficients.map((v) => sum(v) / n)
  const bands = (v) => localEnergy(v, width, Math.log2(width))
  const [a, b, c] = coefficients.map((v) => bands(v.slice()))
  const pair = (u, v) => bands(coefficients[u].map((x, i) => x + coefficients[v][i]))
  const ab = pair(0, 1),
    ac = pair(0, 2),
    bc = pair(1, 2)
  const forms = a.map((aa, j) => [
    aa,
    b[j],
    c[j],
    ab[j] - aa - b[j],
    ac[j] - aa - c[j],
    bc[j] - b[j] - c[j],
  ])
  return { means, forms }
}

export function powerOf([a, b, c, ab, ac, bc], x, y, z) {
  return Math.max(0, a * x * x + b * y * y + c * z * z + ab * x * y + ac * x * z + bc * y * z)
}

export function powerBank(dir, fade) {
  return range(85).map((index) => {
    const profile = read(join(dir, 'filters', index + '.json'))
    assert.equal(profile.index, index)
    const data = points(join(dir, 'filters', index + '.bin'), profile.windows)
    const image = rampMoments(data, 128, fade)
    return { ...profile, image, fade }
  })
}

// Average a clipped ramp in linear light. Invert the piecewise-linear
// mean function with a bounded bisection, including dark, saturated inks.
export function swatches(goal, base, means, weight, swing) {
  const [a, b, c] = means
  const ramp = [[], [], []]
  let distance = 0
  for (let j = 0; j < 3; j++) {
    const center = base[j],
      target = goal.mean[j]
    const requested = swing * clamp(goal.slope[j], 0.36, 1.65)
    const change = clamp(
      ((target - center) * 0.83) / Math.max(0.09, weight),
      -goal.rms * 0.8,
      goal.rms * 0.8,
    )
    const need = clamp(a * center + change, 0, a)
    // At a black midpoint the positive half is still visible. At white
    // the negative half remains. Bound the slope before solving for the
    // midpoint, so the requested mean is in the range of the response.
    const contrast = Math.min(requested, c > 0 ? need / c : 1, b < 0 ? (a - need) / -b : 1)
    const response = (x) => a * x + b * Math.min(x, contrast) + c * Math.min(1 - x, contrast)
    let lo = 0,
      hi = 1
    for (let i = 0; i < 16; i++) {
      const x = (lo + hi) / 2
      if (response(x) < need) lo = x
      else hi = x
    }
    const mid = (lo + hi) / 2
    ramp[0].push(clamp(mid - contrast))
    ramp[1].push(mid)
    ramp[2].push(clamp(mid + contrast))
    distance += Math.abs((1 - a * weight) * center + weight * response(mid) - target)
  }
  const [lo, mid, hi] = ramp.map(dot)
  return { ramp, distance: distance / 3, terms: [mid - dot(base), mid - lo, hi - mid] }
}

// For two independent stationary signals the surviving variances of the
// product can be estimated from the product of their low-pass variances.
// Keep the cross terms of the ramp exactly, even for asymmetric colours.
export function combination(old, image) {
  let a = 0,
    b = 0
  const residual = range(old.length)
    .reverse()
    .map((i) => {
      const before = a * b
      a += old[i]
      b += image.forms[i][0]
      return a * b - before
    })
    .reverse()
  return ([x, y, z], w) => {
    const retained = sq(1 - image.means[0] * w)
    return old.map((v, j) => retained * v + w * w * (residual[j] + powerOf(image.forms[j], x, y, z)))
  }
}

export function matchPower(got, expected) {
  assert.equal(got.length, expected.length)
  const a = safe(sum(got)),
    b = safe(sum(expected))
  const tv = sum(got.map((v, j) => Math.abs(v / a - expected[j] / b))) * 0.5
  const rms = Math.sqrt(a / b)
  return { tv, rms }
}

export function lightPower({ goal, base, source, old, pitch, bank, low }) {
  let best
  const baseline = matchPower(old, source).tv
  for (const kernel of bank) {
    const { image, fade, filter } = kernel
    const band = image.forms.slice(0, source.length).map((row) => powerOf(row, 0, 1, 1))
    const { power } = project(old, source, [{ luma: band }], 'luma')
    const guess = clamp(
      (1 - Math.sqrt(((1 - power) * sum(source)) / safe(sum(old)))) / image.means[0],
      0.12,
      0.65,
    )
    const depth = clamp(Math.sqrt((power * sum(source)) / safe(sum(band))) / guess, 0.05, 0.87)
    const combine = combination(old, image)
    const near = low?.(kernel)
    function loss([w, swing]) {
      const color = swatches(goal, base.mean, image.means, w, swing)
      const predicted = combine(color.terms, w)
      const { tv, rms } = matchPower(predicted, source)
      const scale = Math.max(0.035, goal.rms)
      const mismatch = Math.abs(rms - 1)
      const error =
        2.3 * tv +
        0.38 * mismatch +
        0.65 * sq(mismatch) +
        (0.8 * color.distance) / scale +
        4 * Math.max(0, tv - baseline)
      // Flat minima keep more of the original pigment.
      return {
        loss: error + (near?.(color, w) ?? 0) + 0.046 * w * w + 0.012 * swing * swing,
        color,
        tv,
        rms,
      }
    }
    const fit = refine(
      [guess, depth],
      [
        [0, 0.82],
        [0.02, 1],
      ],
      loss,
    )
    if (!best || fit.loss < best.loss) best = { ...fit, kernel }
  }
  assert.ok(best)
  const {
    kernel: { filter, fade },
    coefficients: [weight],
    color,
  } = best
  return {
    lumaDetail: fixed(weight),
    lumaGain: filter.gain,
    lumaSizeM: fixed(clamp(filter.spacing * pitch, 1e-5, 1e5)),
    pigment: color.ramp.map((rgb) => rgb.map((v) => fixed(v))),
    ...(fade && { fade }),
  }
}
