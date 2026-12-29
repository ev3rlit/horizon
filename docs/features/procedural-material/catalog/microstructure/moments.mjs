// A small non-negative power fit. Each column is a measured response of
// one stationary field, in physical units. Only the selected powers become
// graph inputs, never the source samples or a per-pixel residual.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { read, readCandidate } from '../improvement/reference.mjs'
import { fixed, distribution } from '../improvement/structure.mjs'
import { geometry, spectra, summary } from './prior.mjs'
import { clamp, points, project, dry } from './fit.mjs'

const sum = (v) => v.reduce((s, x) => s + x, 0)
const dot = (a, b) => sum(a.map((x, i) => x * b[i]))
const unit = (a) => a.map((v) => v / Math.max(sum(a), 1e-15))
const width = (x) => x.at(-1) - x[0]
const square = (x) => x * x
const tangent = (degrees) => Math.tan((clamp(degrees, 0.03, 85) * Math.PI) / 180)
const floor = (x) => Math.max(1e-8, x)

function powerFit(columns, goal) {
  const lengths = columns.map((c) => floor(dot(c, c)))
  const weights = columns.map(() => 0)
  const residual = goal.slice()
  // Cyclic non-negative least squares. The number of basis vectors is at
  // most three, so bound convergence even when two responses nearly agree.
  for (let i = 0; i < 80; i++) {
    let change = 0
    for (const [j, c] of columns.entries()) {
      const next = Math.max(
        0,
        weights[j] + (dot(c, residual) - 0.0002 * weights[j]) / (lengths[j] + 0.0002),
      )
      const delta = next - weights[j]
      for (let k = 0; k < goal.length; k++) residual[k] -= c[k] * delta
      change += Math.abs(delta) * Math.sqrt(lengths[j])
      weights[j] = next
    }
    if (change < 1e-7) break
  }
  return { weights, residual }
}

/** Nonnegative orthogonal matching pursuit, retaining the authored base. */
export function sparsePower(base, bank, desired, count = 2) {
  assert.ok([base, ...bank].every((c) => c.length === desired.length && c.every(Number.isFinite)))
  const active = [base],
    indices = []
  let fit = powerFit(active, desired)
  for (let step = 0; step < count; step++) {
    let best = -1,
      alignment = 1e-5
    for (const [j, d] of bank.entries()) {
      if (indices.includes(j)) continue
      const dotProduct = dot(d, fit.residual) / Math.sqrt(dot(d, d) + 1e-8)
      if (dotProduct > alignment) {
        best = j
        alignment = dotProduct
      }
    }
    if (best === -1) break
    indices.push(best)
    active.push(bank[best])
    fit = powerFit(active, desired)
  }
  assert.ok(fit.weights.every((x) => Number.isFinite(x) && x >= 0))
  return { indices, ...fit }
}

function atScale(ranges, ratio) {
  const b = ranges.findIndex((r) => r.ratio >= ratio)
  if (b < 0) return ranges.at(-1)
  if (!b) return ranges[0]
  const x = ranges[b - 1],
    y = ranges[b]
  const t = (ratio - x.ratio) / (y.ratio - x.ratio)
  const between = (key) => x[key].map((v, i) => v * (1 - t) + y[key][i] * t)
  return { angles: between('angles'), height: between('height') }
}

export function kernelBank(work) {
  return Array.from({ length: 85 }, (_, i) => {
    const kernel = read(join(work, 'filters', i + '.json'))
    const transfer = read(join(work, 'footprints', i + '.json'))
    assert.equal(transfer.windows, kernel.windows)
    assert.deepEqual(transfer.filter, kernel.filter)
    const detail = points(join(work, 'filters', i + '.bin'), kernel.windows)
    const e = transfer.ranges.find((v) => v.ratio === 8)
    const coarse = points(join(work, 'footprints', i + '.bin'), e.windows)
    return { ...kernel, detail, coarse, ranges: transfer.ranges }
  })
}

// The old and the new bands are uncorrelated. Match squared slope, height,
// and spectral proportions at both scales. Angular statistics use tangent
// slopes. Normal energy is computed on the length of the projected unit normal.
function columns(target) {
  const q = target.fine.length
  return ({ height, angle, lowHeight, lowAngle, fine, substrate }) => {
    const ratio = (x, ref) => square(x / floor(ref))
    const centre = ratio(angle[1], target.angle[1])
    const edge = ratio(angle[2], target.angle[2])
    // A single sparse, vertical fissure is not representative of the RMS
    // on a pitted surface. Include the centre as well as the steep tail.
    const power = 0.58 * centre + 0.42 * edge
    return [
      1.2 * ratio(width(height), width(target.height)),
      0.87 * ratio(width(lowHeight), width(target.lowHeight)),
      0.94 * centre,
      0.77 * edge,
      0.41 * ratio(lowAngle[1], target.lowAngle[1]),
      0.78 * ratio(lowAngle[2], target.lowAngle[2]),
      ...unit(fine.slice(0, q)).map((x) => 3 * x * power),
      substrate ? 0.27 : 0,
    ]
  }
}

// Summarise stratified, synthetic samples of the selected basis. Use the
// original baseline windows and independent phase for each additional band.
function synthesis(raw, coarse, gain, terms, coarseSamples) {
  const heights = [],
    slopes = []
  const count = coarseSamples ? 128 * 128 : raw.length / 7
  for (let i = 0; i < count; i += coarseSamples ? 3 : 11) {
    let h, x, y
    if (coarseSamples) {
      const a = coarse[2],
        index = 4 * i
      h = (a[index + 3] - coarse[3][index + 3] * 0.5) * gain
      x = a[index] * gain
      y = a[index + 1] * gain
    } else {
      h = raw[7 * i + 5] * gain
      x = raw[7 * i + 3] * gain
      y = raw[7 * i + 4] * gain
    }
    for (const [j, t] of terms.entries()) {
      const signal = coarseSamples ? t.kernel.coarse : t.kernel.detail
      const k = 3 * ((i + 3721 * j) % count)
      h += t.amplitude * signal[k]
      x += t.scale * signal[k + 1]
      y += t.scale * signal[k + 2]
    }
    heights.push(h)
    slopes.push(Math.hypot(x, y))
  }
  return {
    angle: distribution(slopes, [0.1, 0.5, 0.9]),
    height: distribution(heights, [0.05, 0.2, 0.5, 0.95]),
  }
}

export function relief({
  id,
  pitch,
  ratio,
  directory = 'basis',
  goal,
  native,
  previous,
  low,
  basis,
  work,
  prior,
  bank,
}) {
  const off = { normalGain: 0.34, normalSizeM: fixed(clamp(5.9 * pitch, 1e-5, 1e5)), ...dry }
  const ref = low.reference,
    gen = low.generated
  if (!goal.heightM || !native.normal || !previous.normal || !ref.heightM || !ref.angleDeg) return off
  const profile = geometry.get(id).profile
  const target = {
    height: goal.heightM,
    angle: profile.angles.slice(0, 3).map(tangent),
    lowHeight: ref.heightM,
    lowAngle: ref.angleDeg.map(tangent),
    fine: native.normal,
    substrate: true,
  }
  const detail = points(join(work, directory, id + '.bin'), basis.windows)
  const angles = []
  for (let j = 0; j < detail.length / 7; j += 7)
    angles.push(Math.hypot(detail[7 * j + 3], detail[7 * j + 4]))
  const old = {
    height: basis.statistics.heightM,
    angle: distribution(angles, [0.1, 0.5, 0.9]),
    lowHeight: gen.heightM,
    lowAngle: gen.angleDeg.map(tangent),
    fine: previous.normal,
    substrate: true,
  }
  const response = columns(target)
  const dictionary = bank.map((kernel) => {
    const coarse = atScale(kernel.ranges, ratio)
    return response({
      height: kernel.height.map((v) => v * pitch),
      angle: kernel.range,
      lowHeight: coarse.height.map((v) => v * pitch),
      lowAngle: coarse.angles,
      fine: kernel.normal,
      substrate: false,
    })
  })
  const { indices, weights } = sparsePower(response(old), dictionary, response(target))
  const gain = clamp(Math.sqrt(weights[0]), 0.002, 1.22)
  const terms = indices
    .map((index, i) => {
      const kernel = bank[index]
      const scale = clamp(Math.sqrt(weights[i + 1]), 0, kernel.filter.spacing)
      return { kernel, scale, amplitude: scale * pitch }
    })
    .filter((t) => t.amplitude > 1e-10)
    .sort((a, b) => a.kernel.filter.spacing - b.kernel.filter.spacing)
  const lower = readCandidate(prior, low.stage, id)
  assert.equal(lower.meta.sha256, low.raw)
  const full = synthesis(detail, lower.tile.planes, gain, terms, false)
  // Interpret a single coarse coupon literally only at the pitch where it was
  // measured. Rectangular originals use interpolated moments in the fit above.
  const coarse =
    Math.abs(ratio - 8) < 0.2 ? synthesis(detail, lower.tile.planes, gain, terms, true) : null
  const targetScale = (q, s) => clamp(q / floor(s), 0.45, 2)
  const widthRatio = targetScale(width(target.height), width(full.height))
  const slopeRatio = targetScale(target.angle[2], full.angle[2])
  const medianRatio = targetScale(target.angle[1], full.angle[1])
  const broadRatio = coarse ? targetScale(width(target.lowHeight), width(coarse.height)) : 1
  const broadSlope = coarse ? targetScale(target.lowAngle[2], coarse.angle[2]) : 1
  const factor = clamp(
    Math.pow(widthRatio, 0.25) *
      Math.pow(slopeRatio, 0.23) *
      Math.pow(medianRatio, 0.2) *
      Math.pow(broadRatio, 0.14) *
      Math.pow(broadSlope, 0.18),
    0.63,
    1.42,
  )
  const shift =
    0.57 * (target.height[1] - factor * full.height[1]) +
    0.43 * (target.height[2] - factor * full.height[2])
  const center = coarse
    ? 0.54 * (low.shape.threshold - factor * coarse.height[1]) +
      0.46 * (target.lowHeight[1] - factor * coarse.height[2])
    : shift
  const datumM = fixed(clamp(shift * 0.65 + center * 0.35, -1000, 1000))
  const band = (t) => ({
    sizeM: fixed(clamp(t.kernel.filter.spacing * pitch, 1e-5, 1e5)),
    gain: t.kernel.filter.gain,
    amplitudeM: fixed(clamp((t.amplitude * factor) / 0.94, 0, 1000)),
  })
  const pore = terms[0] && band(terms[0])
  const foundation = terms.length > 1 ? band(terms[1]) : undefined
  return {
    ...off,
    reliefGain: fixed(gain * factor),
    datumM,
    ...(pore && { normalGain: pore.gain, normalSizeM: pore.sizeM, normalDepthM: pore.amplitudeM }),
    ...(foundation && { foundation }),
  }
}

// A bounded reflectance fit. Account for the nonlinear fade and for clipped
// dark and light stops. Using the unfaded noise variance over-darkens pale
// plaster, and tinting by a fixed amount changes even a subpixel pattern.
function pigment(goal, observed, native, old, pitch, ratio, bank) {
  const short = bank.filter((f) => f.filter.spacing <= Math.max(2.45, Math.min(10.6, ratio)))
  const { power, filter } = project(old, native, short, 'luma')
  const fade = 0.13,
    amount = clamp(power, 0, 0.91)
  const sd = Math.sqrt(sum(native)),
    prior = Math.sqrt(sum(old))
  const sign = goal.slope.map((x) => clamp(x, 0.4, 1.55))
  const middle = goal.mean.map((m, i) =>
    clamp(m + clamp((m - observed.mean[i]) * 0.72, -goal.rms * 0.5, goal.rms * 0.5)),
  )
  const swing = clamp(4.15 * sd, 0.025, 0.73)
  const pigment = [-1, 0, 1].map((k) => middle.map((m, j) => fixed(clamp(m + k * sign[j] * swing))))
  const light = (c) => dot(c, [0.2126, 0.7152, 0.0722])
  const levels = pigment.map(light)
  const mu = light(observed.mean)
  let w = 0,
    ww = 0,
    a = 0,
    aa = 0,
    n = 0
  for (let j = 0; j < filter.detail.length; j += 15) {
    const x = clamp(0.94 * filter.detail[j], -1, 1),
      mask = clamp(Math.abs(x) / fade)
    const pigment = levels[1] + (levels[x < 0 ? 0 : 2] - levels[1]) * Math.abs(x)
    const shift = mask * (pigment - mu)
    w += mask
    ww += mask * mask
    a += shift
    aa += shift * shift
    n++
  }
  w /= n
  ww /= n
  a /= n
  aa /= n
  const variation = Math.sqrt(Math.max(0.000001, aa - a * a))
  const strength = (Math.sqrt(amount) * sd) / variation
  const preserve = (1 - (Math.sqrt(1 - amount) * sd) / Math.max(prior, 1e-6)) / floor(w)
  // Attenuating by the random envelope also transfers some energy from the
  // substrate into the new band. Compensate for that before clamping the mix.
  const variance = variation * variation + Math.max(0, ww - w * w) * prior * prior
  const correct = variation / Math.sqrt(variance)
  const weight =
    amount < 0.008 ? 0 : clamp(0.78 * strength * correct + 0.22 * clamp(preserve), 0.02, 0.76)
  return {
    lumaSizeM: fixed(clamp(filter.filter.spacing * pitch, 1e-5, 1e5)),
    lumaGain: filter.filter.gain,
    fade,
    lumaDetail: fixed(weight),
    pigment,
  }
}

export function momentFitter(prior, work) {
  const bank = kernelBank(work)
  return (id) => {
    const goal = read(join(work, 'input', id + '.json'))
    const record = read(join(work, 'basis', id + '.json'))
    const basis = record.samples[0]
    const { source: native, samples } = spectra.get(id)
    const previous = samples[1],
      low = summary.get(id)
    assert.equal(record.transfer, 'checked')
    assert.equal(previous.raw, basis.raw)
    assert.deepEqual([goal.basisHash, goal.sourceHash], [record.basisHash, record.sourceHash])
    const { width, height, extentM } = record
    const pitch = Math.max(extentM[0] / width, extentM[1] / height)
    const ratio = Math.max(...extentM) / 128 / pitch
    const color = pigment(goal, basis.statistics, native.luma, previous.luma, pitch, ratio, bank)
    const contour = relief({ id, pitch, ratio, goal, native, previous, low, basis, work, prior, bank })
    const paired = { ...color, ...contour, smoothZone: true }
    const neutral = {
      ...color,
      ...dry,
      normalSizeM: contour.normalSizeM,
      normalGain: contour.normalGain,
      smoothZone: true,
    }
    return {
      paired,
      pigment: neutral,
      contour: { ...paired, lumaDetail: 0 },
      neutral: { ...neutral, lumaDetail: 0 },
    }
  }
}
