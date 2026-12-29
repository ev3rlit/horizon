// Only aggregate measurements and responses of a unit band enter this projection.
// It fits the colour and relief power independently before submitting a graph.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { hash, read } from '../improvement/reference.mjs'
import { fixed, distribution } from '../improvement/structure.mjs'
import { spectra, geometry, original } from './prior.mjs'
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const sum = (a) => a.reduce((x, y) => x + y, 0)
const norm = (a) => a.map((v) => v / Math.max(sum(a), 1e-14))
const square = (x) => x * x
const radians = (degrees) => Math.tan((clamp(degrees, 0.06, 74) * Math.PI) / 180)
const dot = (a, b) => sum(a.map((v, i) => v * b[i]))
export function project(old, ref, filters, key) {
  const a = norm(old),
    b = norm(ref)
  const missing = b.map((v, i) => v - a[i])
  let best
  for (const filter of filters) {
    // Fit a fractional contribution of nonnegative energy. The fitted sum
    // retains some power in the authored layout, even in very fine aggregate.
    const response = norm(filter[key].slice(0, a.length))
    const axis = response.map((v, i) => v - a[i])
    const power = clamp(dot(missing, axis) / (dot(axis, axis) + 0.001), 0, 0.935)
    const error = sum(missing.map((v, i) => square(v - power * axis[i]))) + 0.001 * power * power
    assert.ok(Number.isFinite(error), 'invalid spectral projection')
    if (!best || error < best.error) best = { power, error, filter }
  }
  return best
}
export function colorBand(goal, base, target, old, pitch, bank) {
  const { power, filter } = project(old, target, bank, 'luma')
  const { gain, spacing } = filter.filter
  const desired = Math.sqrt(sum(target)),
    existing = Math.sqrt(sum(old))
  const amplitude = Math.sqrt(sum(filter.luma))
  const channels = goal.slope.map((s) => clamp(s, 0.3, 1.8))
  const room = Math.min(...goal.mean.map((m, k) => Math.max(0.045, Math.min(m, 1 - m)) / channels[k]))
  const residual = (Math.sqrt(power) * desired) / Math.max(0.01, amplitude)
  const weight =
    power < 0.008
      ? 0
      : clamp(
          Math.max(
            1 - (Math.sqrt(1 - power) * desired) / Math.max(1e-6, existing),
            residual / (1.27 * room),
            0.18 * power,
          ),
          0.055,
          0.72,
        )
  const scale = weight
    ? clamp(residual / weight, 0, Math.max(0.025, 1.45 * room))
    : clamp(goal.rms * 6, 0.06, 0.7)
  const mid = goal.mean.map((v, j) =>
    clamp(v + clamp(((v - base.mean[j]) * (1 - weight)) / Math.max(0.08, weight), -goal.rms, goal.rms)),
  )
  const pigment = [-1, 0, 1].map((sign) =>
    mid.map((m, k) => fixed(clamp(m + sign * channels[k] * scale))),
  )
  return {
    lumaSizeM: fixed(clamp(pitch * spacing, 1e-5, 1e5)),
    lumaDetail: fixed(weight),
    lumaGain: gain,
    pigment,
  }
}
export function points(file, pin) {
  const buf = readFileSync(file)
  assert.equal(hash(buf), pin)
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
}
function contour(goal, prior, target, old, pitch, bank, dir, id) {
  const { power, filter } =
    target && old ? project(old, target, bank, 'normal') : { power: 0, filter: bank[22] }
  const { gain, spacing } = filter.filter
  const size = fixed(clamp(pitch * spacing, 1e-5, 1e5))
  const off = { normalSizeM: size, normalGain: gain, normalDepthM: 0, reliefGain: 1, datumM: 0 }
  // Never manufacture a physical reference for an unscaled displacement or an invalid normal.
  if (!goal.heightM || !target || !old) return off
  const profile = geometry.get(id).profile
  const requested = radians(profile.angles[2])
  const baseline = radians(original.get(id).samples[1].p90)
  const reference = goal.heightM
  const existing = prior.statistics.heightM
  const wantedSpan = Math.max(1e-9, reference[3] - reference[0])
  const ratio = clamp(requested / baseline, 0.05, 4)
  // Start with the observed slopes. Predict their vector sum on independent
  // stationary samples to retain the datum and avoid doubling high crests.
  const left = clamp(Math.sqrt(1 - power) * ratio, 0.115, 1.65)
  const right = power > 0.008 ? (Math.sqrt(power) * requested) / filter.range[2] : 0
  const raw = points(join(dir, 'basis', id + '.bin'), prior.windows)
  const wave = points(join(dir, 'filters', filter.index + '.bin'), filter.windows)
  const heights = [],
    slopes = []
  for (let i = 0; i < raw.length / 7; i += 4) {
    slopes.push(
      Math.hypot(
        left * raw[i * 7 + 3] + right * wave[i * 3 + 1],
        left * raw[i * 7 + 4] + right * wave[i * 3 + 2],
      ),
    )
    heights.push(left * (raw[i * 7 + 5] - existing[2]) + right * pitch * wave[i * 3])
  }
  const q = distribution(heights, [0.05, 0.2, 0.5, 0.95])
  const p90 = distribution(slopes, [0.9])[0]
  const angleScale = requested / Math.max(p90, 1e-5)
  const widthScale = wantedSpan / Math.max(1e-10, q[3] - q[0])
  const correction = clamp(Math.pow(angleScale, 0.7) * Math.pow(widthScale, 0.3), 0.54, 1.55)
  const reliefGain = fixed(clamp(left * correction, 0.08, 2))
  const normalDepthM = fixed(clamp(right * pitch * correction, 0, Math.min(1000, size)))
  const contour20 = reference[1] - correction * (q[1] - q[2])
  const datumM = fixed(
    clamp(0.45 * reference[2] + 0.55 * contour20 - reliefGain * existing[2], -1000, 1000),
  )
  return { ...off, reliefGain, normalDepthM, datumM }
}
export const dry = { normalDepthM: 0, reliefGain: 1, datumM: 0 }
export function fitter(dir) {
  const filters = Array.from({ length: 85 }, (_, i) => {
    const r = read(join(dir, 'filters', i + '.json'))
    assert.equal(r.index, i)
    return r
  })
  return (id) => {
    const target = read(join(dir, 'input', id + '.json'))
    const baseline = read(join(dir, 'basis', id + '.json'))
    const b = spectra.get(id),
      { source } = b
    const before = b.samples[1],
      prior = baseline.samples[0]
    assert.equal(baseline.transfer, 'checked')
    assert.equal(prior.raw, before.raw)
    assert.deepEqual([baseline.sourceHash, baseline.basisHash], [target.sourceHash, target.basisHash])
    const pitch = Math.max(b.extentM[0] / b.width, b.extentM[1] / b.height)
    const luma = colorBand(target, prior.statistics, source.luma, before.luma, pitch, filters)
    const normal = contour(target, prior, source.normal, before.normal, pitch, filters, dir, id)
    const paired = { ...luma, ...normal }
    return {
      paired,
      pigment: { ...paired, ...dry },
      contour: { ...paired, lumaDetail: 0 },
      neutral: { ...paired, lumaDetail: 0, ...dry },
    }
  }
}
