// Use the measured height span and the two resolution scales to keep the
// original long wave when reducing the slopes of sharp edges. The fitted
// coefficients change the height and its analytic derivatives together.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { read, readCandidate } from '../improvement/reference.mjs'
import { fixed, distribution } from '../improvement/structure.mjs'
import { geometry, original, spectra, summary } from './prior.mjs'
import { colorBand, clamp, points, project, dry } from './fit.mjs'

const span = (h) => Math.max(1e-9, h.at(-1) - h[0])
const tan = (x) => Math.tan((clamp(x, 0.06, 74) * Math.PI) / 180)
const norm = ([, median, high]) => Math.pow(tan(high), 0.67) * Math.pow(1.85 * tan(median), 0.33)
const difference = (t, v) => Math.sqrt(Math.max(0, t * t - v * v))
function solve({ id, folder, base, prior, info, target, source, old, pitch, filters, low, full }) {
  const output = { normalSizeM: fixed(Math.max(1e-5, pitch * 5.9)), normalGain: 0.34, ...dry }
  if (!target.heightM || !source.normal || !old.normal) return output
  const height = target.heightM
  const minSpan = span(height)
  const desired = norm(info.profile.angles)
  const q90 = tan(info.profile.angles[2])
  const window = points(join(folder, 'basis', id + '.bin'), prior.windows)
  const background = read(join(folder, 'waves', id + '.json'))
  const wave = points(join(folder, 'waves', id + '.bin'), background.sha)
  const amplitude = background.amplitudeM
  const lower = readCandidate(base, low.stage, id).tile.planes
  const n = 128 * 128
  // Nominal deposition is bounded by both the measured slope and height range.
  // A highly sloped, thin relief cannot be reproduced by a long wavelength alone.
  const eligible = filters.filter(
    (f) => f.filter.spacing <= 45.5 && (pitch * desired * span(f.height)) / f.range[2] <= minSpan * 0.91,
  )
  const { power, filter } = project(
    old.normal,
    source.normal,
    eligible.length ? eligible : filters.slice(0, 5),
    'normal',
  )
  const detail = points(join(folder, 'filters', filter.index + '.bin'), filter.windows)
  const tilt = [],
    baseHeight = [],
    oldWave = []
  for (let j = 0; j < 4 * n; j += 4) {
    tilt.push(Math.hypot(window[7 * j + 3], window[7 * j + 4]))
    baseHeight.push(window[7 * j + 5])
    oldWave.push(wave[(n + j) * 3 + 2])
  }
  const [median, p90] = distribution(tilt, [0.5, 0.9])
  const slope = Math.max(1e-6, Math.pow(p90, 0.67) * Math.pow(1.85 * median, 0.33))
  const projected = Math.min(0.9, Math.max(power, 1 - (slope / desired) ** 2))
  const k = clamp((Math.sqrt(1 - projected) * desired) / slope, 0.045, 1)
  const size = pitch * filter.filter.spacing
  const depth = clamp(
    (Math.sqrt(projected) * desired * pitch) / filter.range[2],
    0,
    Math.min(size, minSpan * 0.66),
  )
  // Recover low-frequency height power and the coarse slope without changing
  // the finish or forcing unmeasured height onto the normal map.
  const widths = distribution(baseHeight, [0.05, 0.95])
  const coarse = distribution(oldWave, [0.05, 0.95])
  const missing = difference(minSpan, Math.hypot(k * span(widths), depth * span(filter.height)))
  const existing = amplitude * k
  const fill = difference(Math.hypot(missing / span(coarse), existing), 0) - existing
  const waveCap = Math.max(0, Math.min(minSpan * 1.12, (1 - k) * amplitude + 0.32 * minSpan))
  let restore = clamp(0.7 * fill + 0.3 * (1 - k) * amplitude, 0, waveCap)
  // Check the angular budget of the broad term on the actual 128 grid.
  const coarseSlopes = []
  for (let j = 0; j < n; j += 4)
    coarseSlopes.push(
      Math.hypot(
        k * lower[2][4 * j] + restore * wave[3 * j],
        k * lower[2][4 * j + 1] + restore * wave[3 * j + 1],
      ),
    )
  const projectedLow = distribution(coarseSlopes, [0.9])[0]
  const low90 = tan((low.reference.angleDeg ?? low.generated.angleDeg)[2])
  if (projectedLow > low90) restore *= clamp(low90 / projectedLow, 0.25, 1)
  const angles = [],
    heights = []
  for (let j = 0; j < 4 * n; j += 4) {
    const h = (j + n) * 3
    const x = k * window[7 * j + 3] + restore * wave[h] + (depth * detail[j * 3 + 1]) / pitch
    const y = k * window[7 * j + 4] + restore * wave[h + 1] + (depth * detail[j * 3 + 2]) / pitch
    angles.push(Math.hypot(x, y))
    heights.push(k * window[7 * j + 5] + restore * wave[h + 2] + depth * detail[j * 3])
  }
  const q = distribution(heights, [0.05, 0.2, 0.5, 0.95])
  const upper = distribution(angles, [0.9])[0]
  const response = clamp(
    Math.pow(minSpan / span(q), 0.48) *
      Math.pow(q90 / Math.max(1e-7, upper), 0.29) *
      Math.pow(low90 / Math.max(1e-7, projectedLow), 0.23),
    0.7,
    1.25,
  )
  const reliefGain = fixed(clamp(k * response, 0.04, 1.1))
  const restoreM = fixed(clamp(restore * response, 0, 1000))
  const normalDepthM = fixed(clamp(response * depth, 0, 1000))
  const normalSizeM = fixed(clamp(size, 1e-5, 1e5))
  const normalGain = filter.filter.gain
  // Preserve the original median relative to the measured valley threshold.
  const measuredMedian = prior.statistics.heightM[2]
  const datumM = fixed(
    clamp(
      0.65 * height[2] +
        0.35 * (height[1] - (q[1] - q[2]) * response) -
        reliefGain * measuredMedian -
        restoreM * distribution(oldWave, [0.5])[0],
      -1000,
      1000,
    ),
  )
  return { normalSizeM, normalGain, normalDepthM, reliefGain, datumM, ...(restoreM && { restoreM }) }
}

export function balancedFitter(base, folder) {
  const filters = Array.from({ length: 85 }, (_, i) => read(join(folder, 'filters', i + '.json')))
  return (id) => {
    const full = original.get(id),
      low = summary.get(id)
    const { source, samples } = spectra.get(id)
    const info = geometry.get(id)
    const target = read(join(folder, 'input', id + '.json'))
    const basis = read(join(folder, 'basis', id + '.json'))
    const prior = basis.samples[0]
    const old = samples[1]
    assert.equal(prior.raw, old.raw)
    assert.equal(basis.transfer, 'checked')
    assert.deepEqual([basis.sourceHash, basis.basisHash], [target.sourceHash, target.basisHash])
    const pitch = Math.max(info.extentM[0] / info.width, info.extentM[1] / info.height)
    const short = filters.filter((f) => f.filter.spacing <= 7.9)
    const micro = colorBand(target, prior.statistics, source.luma, old.luma, pitch, short)
    const tint = { ...micro, lumaDetail: fixed(0.95 * micro.lumaDetail), fade: 0.21 }
    const contour = solve({
      id,
      folder,
      base,
      prior,
      info,
      target,
      source,
      old,
      pitch,
      filters,
      low,
      full,
    })
    const paired = { ...tint, ...contour }
    const neutral = { ...tint, ...dry, normalGain: paired.normalGain, normalSizeM: paired.normalSizeM }
    return {
      paired,
      pigment: neutral,
      contour: { ...paired, lumaDetail: 0 },
      neutral: { ...neutral, lumaDetail: 0 },
    }
  }
}
