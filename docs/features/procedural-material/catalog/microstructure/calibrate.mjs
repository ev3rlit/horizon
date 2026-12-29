// Numerical refinement of the existing two-band mixture. All probes here
// are statistics of the one submitted surface in response.mts. Only the
// resulting coefficients are passed to the graph author and charged there.
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { hash, read } from '../improvement/reference.mjs'
import { fixed } from '../improvement/structure.mjs'
import { clamp } from './fit.mjs'
import { physicalFit } from './covariance.mjs'

const sq = (x) => x * x
const sum = (v) => v.reduce((a, b) => a + b, 0)
const qColor = [0.01, 0.1, 0.5, 0.9, 0.99]
const qHeight = [0.05, 0.2, 0.5, 0.95]
const qAngle = [0.1, 0.5, 0.9]
const span = (v) => Math.max(1e-8, v.at(-1) - v[0])
const rank = (values, points) => {
  values.sort()
  return points.map((f) => values[Math.floor(f * values.length)])
}
// Directly sum squared deviations within each dyadic parent. Never
// mix the last row of a window with the first row of another window.
export function localEnergy(values, width, levels) {
  const result = []
  let n = values.length
  assert.ok(width >= 1 && n > 0 && n % (width * width) === 0 && Number.isInteger(Math.log2(width)))
  for (let j = 0; j < levels && width > 1; j++) {
    let v = 0,
      p = 0
    for (let i = 0; i < n; i += 2 * width) {
      for (let k = i; k < i + width; k += 2) {
        const a = values[k],
          b = values[k + 1],
          c = values[k + width],
          d = values[k + width + 1]
        const mean = (a + b + c + d) * 0.25
        values[p++] = mean
        v += sq(a - mean) + sq(b - mean) + sq(c - mean) + sq(d - mean)
      }
    }
    result.push(v / n)
    width /= 2
    n = p
  }
  return result
}
function distance(got, expected) {
  const a = Math.max(1e-12, sum(got)),
    b = Math.max(1e-12, sum(expected.slice(0, got.length)))
  let tv = 0
  for (let i = 0; i < got.length; i++) tv += Math.abs(got[i] / a - expected[i] / b)
  const rms = Math.sqrt(a / b)
  return { tv: tv * 0.5, rms, loss: tv + 0.45 * sq(rms - 1) + 0.18 * Math.abs(rms - 1) }
}
function smoothError(x) {
  const d = Math.abs(x)
  return 0.37 * d + (d < 0.5 ? d * d : d - 0.25)
}
function targetScale(reference, source) {
  const weights = [0.18, 0.25, 0.38, 0.19]
  return weights.reduce((s, w, i) => s + w * (reference[i] - source[i]), 0)
}
// Solve one bounded coordinate at a time. Starting values are retained
// on ties. Constraint bounds are physical (e.g. keep stops inside gamut).
export function refine(start, bounds, error) {
  const x = start.slice()
  assert.equal(bounds.length, x.length)
  let result = error(x)
  assert.ok(Number.isFinite(result.loss))
  for (const step of [0.41, 0.22, 0.12, 0.054, 0.026]) {
    for (const i of x.keys()) {
      const [lo, hi] = bounds[i]
      assert.ok(hi >= lo && x[i] <= hi + 1e-6 && x[i] >= lo - 1e-6)
      const stride = step * (hi - lo)
      if (!stride) continue
      const origin = x[i]
      let best = origin
      for (const jump of [-1, 1, -2, 2]) {
        x[i] = clamp(origin + stride * jump, lo, hi)
        if (x[i] === origin || x[i] === best) continue
        const next = error(x)
        assert.ok(Number.isFinite(next.loss))
        if (next.loss + 1e-10 < result.loss) {
          result = next
          best = x[i]
        }
      }
      x[i] = best
    }
  }
  return { coefficients: x, ...result }
}

// The reference includes both the original grid and the 128-square
// footprint. Use the same shared controls for both of them.
export function preimage(curve, y) {
  for (let i = 1; i < curve.length; i++) {
    const [x0, y0] = curve[i - 1],
      [x1, y1] = curve[i]
    if (y1 > y0 && y <= y1) return x0 + (x1 - x0) * clamp((y - y0) / (y1 - y0))
  }
  return curve.at(-1)[0]
}

// A repeat uses the *measured* response of the first fit as its origin.
// Local windows supply only changes. Unresolved octaves retain their full
// measured energy. Scaling is exact for a uniform gain on the resolved ones.
export function calibratedEnergy(values, atRest, actual) {
  assert.equal(values.length, atRest.length)
  assert.ok(values.length <= actual.length)
  return actual.map((origin, i) => {
    if (i >= values.length) return origin
    const reference = atRest[i]
    if (reference < 1e-16) return Math.max(0, origin + (values[i] - reference))
    const slope = clamp(origin / reference, 0.25, 4)
    return Math.max(0, origin + slope * (values[i] - reference))
  })
}

export function study(info, data, plane, params, physical) {
  const { positions, large, small, lanes, target } = info
  const width = plane ? small : large
  const start = plane ? positions.length * large * large * lanes : 0
  const count = positions.length * width * width
  const to = target[plane]
  const stride = Math.floor(count / 1024) + 1
  const v = new Float64Array(count)
  const q = new Float64Array(Math.ceil(count / stride))
  const h = new Float64Array(q.length)
  const anchor = plane ? null : physical?.anchor
  const energy = {}
  const error = (key) => {
    const levels = to.bands[key]
    const values = localEnergy(v, width, levels.length)
    if (!anchor) return distance(values, levels)
    // The first call is the observation graph at unit multipliers.
    energy[key] ??= values
    return distance(calibratedEnergy(values, energy[key], anchor[key]), levels)
  }
  let angleAtRest
  const curve = params?.toneCurve
  const tone = plane ? physical?.tone : null
  const under = curve && new Float64Array(count)
  const mask = curve && new Float64Array(count)
  if (curve) {
    const [r, g, b] = params.pigment[1]
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b
    for (let i = 0, j = start; i < count; i++, j += lanes) {
      const y = data[j]
      // Use direct measurements at the coarse scale. At full resolution
      // the inverse ramp estimates luminance before gamut clipping.
      under[i] = (tone ? tone.light[i] : preimage(curve, y)) - y
      mask[i] = Math.abs(gray - y) > 1e-6 ? clamp(data[j + 1] / (gray - y)) : 1
    }
  }
  function pigment([amount, scale, share, strength = 1, bright = scale]) {
    for (let i = 0, j = start; i < count; i++, j += lanes) {
      const adjust = curve ? (1 - strength) * under[i] * (1 - amount * mask[i]) : 0
      v[i] =
        (data[j] + adjust + amount * (data[j + 1] + (data[j + 2] > 0 ? bright : scale) * data[j + 2])) *
          (1 - share * data[j + 3]) +
        share * data[j + 4]
    }
    for (let i = 0; i < q.length; i++) q[i] = v[i * stride]
    const light = rank(q, qColor),
      wanted = to.light
    const spread = Math.max(0.035, span(wanted))
    const fit = error('luma')
    const accuracy = sum(
      wanted.map((y, k) => smoothError((light[k] - y) / spread) * [0.11, 0.21, 0.36, 0.21, 0.11][k]),
    )
    const transfer = tone
      ? sum(tone.quantiles.map((v, i) => Math.abs(v - q[Math.floor(((i + 1) * q.length) / 20)]))) /
        (19 * Math.max(0.028, to.rms))
      : 0
    return { ...fit, light, loss: fit.loss + 2.6 * accuracy + 1.05 * transfer }
  }
  function normal([base, broad, detail, step]) {
    for (let i = 0, j = start + 5; i < count; i++, j += lanes) {
      const x = base * data[j] + broad * data[j + 1] + detail * data[j + 2] + step * data[j + 3]
      const y = base * data[j + 4] + broad * data[j + 5] + detail * data[j + 6] + step * data[j + 7]
      const p = x * x + y * y
      v[i] = Math.sqrt(p / (1 + p))
    }
    for (let i = 0, j = start + 13; i < q.length; i++, j += stride * lanes) {
      q[i] = v[i * stride]
      h[i] = base * data[j] + broad * data[j + 1] + detail * data[j + 2] + step * data[j + 3]
    }
    const angle = rank(q, qAngle).map((x) => (Math.asin(x) * 180) / Math.PI)
    if (anchor) {
      angleAtRest ??= angle[2]
      angle[2] = clamp(anchor.p90 + angle[2] - angleAtRest, 0, 90)
    }
    const height = rank(h, qHeight)
    const a = sum(
      angle.map(
        (v, i) => smoothError((v - to.angle[i]) / Math.max(0.95, to.angle[i])) * [0.12, 0.35, 0.53][i],
      ),
    )
    const fit = error('normal')
    const shift = targetScale(to.heightM, height)
    const sensitivity = h[Math.floor(0.26 * h.length)] - h[Math.floor(0.14 * h.length)]
    return { ...fit, shift, angle, height, sensitivity, loss: fit.loss + 0.41 * a }
  }
  return { pigment, normal }
}

function contrastLimit(colors, edge) {
  const center = colors[1]
  let limit = 2
  const end = colors[edge]
  for (const [i, mid] of center.entries()) {
    const d = end[i] - mid
    if (d !== 0) limit = Math.min(limit, (d > 0 ? 1 - mid : -mid) / d)
  }
  return Math.max(1, limit)
}

function damp(a, b, amount) {
  return Math.max(0, a - b) ** 2 * amount
}
export function fitResponse(info, data, params, physical = {}) {
  const probes = info.target.map((_, i) => study(info, data, i, params, physical))
  const ink = params.region?.pigment
  const substrate = params.lumaDetail
  const base = [substrate, 1, 1, 1, 1]
  const bounds = [
    [0, Math.max(0.88, substrate)],
    [0.37, contrastLimit(params.pigment, 0)],
    ink ? [ink.run ? 0.78 : 0.28, Math.min(1.7, 0.95 / ink.share)] : [1, 1],
    params.toneCurve ? [0, 1] : [1, 1],
    [0.37, contrastLimit(params.pigment, 2)],
  ]
  const lights = (x) => probes.map((z) => z.pigment(x))
  const initial = lights(base)
  function colorLoss(x) {
    const predictions = lights(x)
    const [large, small] = predictions
    const limit = physical.errors?.[0] ?? initial[0].tv
    const penalty =
      damp(large.tv, initial[0].tv, 9) +
      damp(small.tv, initial[1].tv, 3) +
      4.2 * Math.max(0, large.tv - limit + 0.012) +
      6 * Math.max(0, Math.abs(1 - large.rms) - (physical.amplitude?.[0] ?? 1))
    const travel =
      sq(x[0] - base[0]) +
      0.35 * sq(x[1] - 1) +
      0.6 * sq(x[2] - 1) +
      0.15 * sq(x[3] - 1) +
      0.35 * sq(x[4] - 1)
    return { loss: large.loss + 0.6 * small.loss + penalty + 0.09 * travel, predictions }
  }
  const color = refine(base, bounds, colorLoss)
  const [a, scale, weight, strength, bright] = color.coefficients
  const middle = params.pigment[1]
  const stops = params.pigment.map((rgb, i) =>
    rgb.map((v, j) => fixed(clamp((v - middle[j]) * (i === 2 ? bright : scale) + middle[j]))),
  )
  const light = {
    ...(params.toneCurve && {
      toneCurve: params.toneCurve.map(([x, y]) => [x, fixed(x + strength * (y - x))]),
    }),
    lumaDetail: fixed(a),
    pigment: stops,
    ...(ink && { region: { ...params.region, pigment: { ...ink, share: fixed(ink.share * weight) } } }),
  }
  const available = info.target.every(
    (r) =>
      r.heightM?.length === 4 &&
      r.heightM.every(Number.isFinite) &&
      r.angle?.length >= 3 &&
      r.bands.normal &&
      r.angle.every(Number.isFinite),
  )
  if (!available) return { light, shape: {}, color }
  const layers = [
    params.reliefGain,
    params.foundation?.amplitudeM,
    params.normalDepthM,
    params.region?.depthM,
  ]
  const limits = layers.map((m, j) =>
    m ? [j === 3 ? 0.09 : 0.035, Math.min([2.8, 4.5, 5.2, 1.58][j], 1000 / Math.abs(m))] : [1, 1],
  )
  const neutral = [1, 1, 1, 1]
  const current = probes.map((z) => z.normal(neutral))
  function solve(x) {
    const predictions = probes.map((z) => z.normal(x))
    const [large, small] = predictions
    // Preserve the measured valley coverage on both grids. A common
    // physical datum shifts the height, leaving its derivative intact.
    const valley = predictions.map((p, j) => info.target[j].heightM[1] - p.height[1])
    const w = predictions.map(
      (p, j) => 1 / Math.max(0.024 * span(info.target[j].heightM), p.sensitivity),
    )
    const floor = (w[0] * valley[0] + w[1] * valley[1]) / (w[0] + w[1])
    const shift = clamp(0.16 * large.shift + 0.13 * small.shift + 0.71 * floor, -1000, 1000)
    let elevation = 0
    for (const [i, p] of predictions.entries()) {
      const ref = info.target[i].heightM
      const range = span(ref)
      const weights = [0.16, 0.3, 0.36, 0.18]
      for (let j = 0; j < 4; j++)
        elevation += weights[j] * smoothError((p.height[j] + shift - ref[j]) / range)
      elevation += 0.6 * smoothError((span(p.height) - range) / range)
      elevation += 0.14 * smoothError((shift - valley[i]) * w[i])
    }
    const limit = physical.errors?.[1] ?? current[0].tv
    const correlation = physical.connection?.(x) ?? 0
    const previous = physical.initial ?? correlation
    const penalty =
      damp(large.tv, current[0].tv, 13) +
      damp(small.tv, current[1].tv, 2.6) +
      16 * Math.max(0, large.tv - limit + 0.02) +
      4.5 * Math.max(0, Math.abs(1 - large.rms) - (physical.amplitude?.[1] ?? 1)) +
      0.42 * correlation +
      3.4 * Math.max(0, correlation - Math.max(0.12, previous + 0.045))
    const spatial = physical.spatial?.(x) ?? 0
    const travel = sum(x.map((v) => sq(Math.log((0.4 + v) / 1.4))))
    return {
      loss: large.loss + 0.64 * small.loss + 0.7 * elevation + penalty + 0.026 * travel + 0.72 * spatial,
      predictions,
      shift,
    }
  }
  // A deep step can saturate the projected normal long before the
  // fine layer is visible. Start on both sides of the saturation bend.
  const subdued = limits.map(([lo, hi], j) => clamp([0.08, 1.5, 2.74, 0.28][j], lo, hi))
  const shapeFit = [neutral, subdued]
    .map((start) => refine(start, limits, solve))
    .reduce((a, b) => (a.loss <= b.loss ? a : b))
  const [left, shoulder, pore, step] = shapeFit.coefficients
  const shape = {
    reliefGain: fixed(params.reliefGain * left),
    normalDepthM: fixed(params.normalDepthM * pore),
    datumM: fixed(shapeFit.shift),
    ...(params.foundation && {
      foundation: { ...params.foundation, amplitudeM: fixed(params.foundation.amplitudeM * shoulder) },
    }),
    ...(params.region?.depthM && { depthM: fixed(params.region.depthM * step) }),
  }
  return { light, shape, color, shapeFit }
}

export function refineControls(params, { light, shape }) {
  const { depthM, ...rest } = shape
  const pigment = { ...params, ...light }
  const geometry = (model) => ({
    ...model,
    ...rest,
    ...(depthM !== undefined && { region: { ...model.region, depthM } }),
  })
  return { paired: geometry(pigment), pigment, contour: geometry(params), neutral: params }
}
export function numericalFitter(work, previous, repeat = false) {
  return (id) => {
    const stem = join(work, repeat ? 'repeat' : 'response', id)
    if (!existsSync(stem + '.json')) return {}
    const info = read(stem + '.json')
    const body = read(join(work, info.stage, 'paired', id + '.json'))
    assert.deepEqual([info.key, info.serial], [body.key, body.serial])
    const buffer = readFileSync(stem + '.bin')
    assert.equal(hash(buffer), info.sha)
    const samples = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)
    assert.equal(samples.length, info.lanes * info.samples)
    const physical = physicalFit(previous, work, info, body.params, samples)
    const stats = fitResponse(info, samples, body.params, physical)
    return refineControls(body.params, stats)
  }
}
