// Fit a measured registration and both detail channels. The calibration
// curve describes five luminance quantiles, not a lookup indexed by position.
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { read } from '../improvement/reference.mjs'
import { fixed } from '../improvement/structure.mjs'
import { measuredLayout } from './register.mjs'
import { kernelBank, relief } from './moments.mjs'
import { project, clamp, dry } from './fit.mjs'
import { spectra, summary, original } from './prior.mjs'
const rms = (spectrum) => Math.sqrt(spectrum.reduce((s, x) => s + x, 0))
const interp = (x, y, t) => x + (y - x) * t
const mixPower = (coeff) => Math.sqrt(clamp(coeff))
const spacing = (x) => fixed(clamp(x, 1e-5, 1e5))

// Exclude blocked or coincident knots and keep the end points exact.
export function curve(old, target, share) {
  const result = [[0, 0]]
  for (let i = 0; i < old.length; i++) {
    const x = fixed(clamp(old[i]))
    if (x <= result.at(-1)[0] + 0.00002 || x >= 0.99998) continue
    const y = fixed(clamp(interp(x, target[i], share), result.at(-1)[1], 1))
    result.push([x, y])
  }
  result.push([1, 1])
  return result
}

function color(goal, base, native, signal, pitch, ratio, bank, registered) {
  const targetRms = rms(native)
  const oldRms = rms(signal)
  const fine = (a) => (a[0] + a[1]) / Math.max(1e-9, rms(a) ** 2)
  const excessive = fine(signal) > fine(native) + 0.04
  const available = excessive ? bank : bank.filter((f) => f.filter.spacing <= Math.max(3.3, ratio))
  const { power, filter } = project(signal, native, available, 'luma')
  const size = filter.filter.spacing
  const share = registered ? 0.93 : 0.46
  const corrected = interp(oldRms, targetRms, share)
  const deviation = mixPower(power) * targetRms
  const rgb = goal.slope.map((r) => clamp(r, 0.49, 1.54))
  const room = Math.max(
    0.025,
    Math.min(...goal.mean.map((v, k) => Math.max(0.025, Math.min(v, 1 - v)) / rgb[k])),
  )
  const unitRms = 0.92 * rms(filter.luma)
  const contribution = deviation / Math.max(1e-5, unitRms)
  // A wide ramp keeps the contribution small enough for the existing surface
  // to show through. Stop before a light or dark tail consumes the entire range.
  const w = clamp(1 - (mixPower(1 - power) * targetRms) / Math.max(1e-6, corrected), 0, 0.8)
  const weight =
    power < 0.003 ? 0 : clamp(Math.max(contribution / Math.max(room * 1.2, 0.11), w / 0.84), 0.024, 0.85)
  const scale = weight
    ? clamp(contribution / weight, 0.03, Math.max(0.15, room * 1.5))
    : clamp(4 * targetRms, 0.05, 0.9)
  const stops = [-1, 0, 1].map((s) => goal.mean.map((v, i) => fixed(clamp(v + s * scale * rgb[i]))))
  const amplitude = weight * unitRms * scale
  const remain = Math.max(0.05, 1 - weight * 0.84)
  const gain = clamp(
    Math.sqrt(Math.max(0, targetRms ** 2 - amplitude ** 2)) / Math.max(1e-6, targetRms * remain),
    0.73,
    1.38,
  )
  const center = goal.light[2]
  const desired = goal.light.map((v) => clamp(center + (v - center) * gain))
  const toneCurve = curve(base.light, desired, share)
  return {
    lumaSizeM: spacing(pitch * size),
    lumaGain: filter.filter.gain,
    lumaDetail: fixed(weight),
    pigment: stops,
    fade: 0.071,
    toneCurve,
  }
}

export function residualFitter(prior, work) {
  const bank = kernelBank(work)
  return (id) => {
    const registered = measuredLayout(work, id)
    const directory = registered ? 's7/native' : 'basis'
    const record = read(join(work, directory, id + '.json'))
    const basis = record.samples[0]
    const historic = spectra.get(id)
    const goal = read(join(work, 'input', id + '.json'))
    const { width, height, extentM } = record
    const pitch = Math.max(extentM[0] / width, extentM[1] / height)
    const ratio = Math.max(...extentM) / 128 / pitch
    const low = summary.get(id)
    const coarse = registered ? read(join(work, 's7/coarse', id + '.json')) : null
    assert.deepEqual([record.sourceHash, record.basisHash], [goal.sourceHash, goal.basisHash])
    assert.equal(record.transfer, 'checked')
    if (registered) {
      const anchor = read(join(work, 's7/registered', id + '.json'))
      assert.deepEqual(anchor.params.registration, registered)
      assert.deepEqual(
        [basis.key, coarse.key, basis.serial, coarse.serial],
        [anchor.key, anchor.key, anchor.serial, anchor.serial],
      )
    } else assert.equal(basis.raw, original.get(id).samples[1].raw)
    const previous = registered ? basis.frequencies : historic.samples[1]
    const native = historic.source
    const paint = color(
      goal,
      basis.statistics,
      native.luma,
      previous.luma,
      pitch,
      ratio,
      bank,
      !!registered,
    )
    const { normalDepthM, reliefGain, datumM, foundation, ...shape } = relief({
      id,
      pitch,
      ratio,
      directory,
      goal,
      native,
      previous,
      work,
      basis,
      bank,
      low: coarse
        ? { ...low, generated: coarse.generated, stage: 's7/coarse', raw: coarse.sha256 }
        : low,
      prior: coarse ? work : prior,
    })
    // The centred signal has zero mean. Blend powers, not the wavelength,
    // for an unmodified body with an existing coarse finish.
    const share = registered ? 1 : 0.57
    const pressure = mixPower(share)
    const broad = foundation
      ? { ...foundation, amplitudeM: fixed(pressure * foundation.amplitudeM) }
      : null
    const scan = read(join(work, 'layout', id + '.json'))
    const stretch =
      registered?.elongation ??
      (registered?.courses && scan.roles[0] !== 'joint'
        ? clamp((1 + scan.coherence) * 1.65, 1, 4)
        : undefined)
    const common = {
      ...(registered && { registration: registered }),
      ...(stretch && { grainStretch: fixed(stretch) }),
      ...paint,
      ...shape,
      smoothZone: true,
    }
    const contour = {
      normalDepthM: fixed(pressure * normalDepthM),
      reliefGain: fixed(interp(1, reliefGain, share)),
      datumM: fixed(share * datumM),
      ...(broad && { foundation: broad }),
    }
    const paired = { ...common, ...contour }
    return {
      paired,
      pigment: { ...common, ...dry },
      contour: { ...paired, lumaDetail: 0 },
      neutral: { ...common, ...dry, lumaDetail: 0 },
    }
  }
}
