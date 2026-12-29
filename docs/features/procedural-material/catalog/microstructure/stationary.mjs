// Apply the measured stationary response to one of the two existing
// structures. A small footprint can show grains that a distant one cannot.
// All arrays of positions or derivatives here stay in the development store.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { read, readCandidate } from '../improvement/reference.mjs'
import { fixed } from '../improvement/structure.mjs'
import { original, summary, spectra } from './prior.mjs'
import { clamp, dry, points, project } from './fit.mjs'
import { refine, localEnergy, study } from './calibrate.mjs'
import { powerBank, rampMoments, lightPower, combination, matchPower } from './power.mjs'

const n = 128 * 128
const square = (x) => x * x
const sum = (a) => a.reduce((x, y) => x + y, 0)
const medianLight = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
const slope = (angle) => Math.tan((clamp(angle, 0.02, 83) * Math.PI) / 180)
const span = (a) => Math.max(1e-9, a.at(-1) - a[0])
const meter = (x) => fixed(clamp(x, 1e-5, 1e5))

// Rescale a measured unit response, never the material or its reference.
// Non-square grids use the closest observed footprint of the same gain.
export function closest(bank, filter, ratio) {
  const length = (filter.spacing * 8) / ratio
  const other = bank.filter((row) => row.filter.gain === filter.gain)
  assert.ok(other.length && length > 0 && Number.isFinite(length))
  return other.reduce((a, b) =>
    Math.abs(Math.log(a.filter.spacing / length)) <= Math.abs(Math.log(b.filter.spacing / length))
      ? a
      : b,
  )
}

function colorPenalty(base, high, low, kernels, ratio) {
  const signal = Float64Array.from(
    { length: n },
    (_, i) => 0.2126 * base[4 * i] + 0.7152 * base[4 * i + 1] + 0.0722 * base[4 * i + 2],
  )
  const mean = sum(signal) / n
  const old = localEnergy(signal, 128, 4)
  const goal = low.bands.luma
  const initial = matchPower(old, goal)
  const target = medianLight(low.mean)
  return (kernel) => {
    const coarse = closest(kernels, kernel.filter, ratio).coarse
    const response = combination(old, coarse)
    return ({ terms: [x, y, z] }, w) => {
      const center = x + medianLight(high.mean) - mean
      const { tv, rms } = matchPower(response([center, y, z], w), goal)
      const [a, b, c] = coarse.means
      const wanted = mean + w * (center * a + y * b + z * c)
      return (
        0.84 * (tv - initial.tv) +
        0.35 * (Math.abs(1 - rms) - Math.abs(1 - initial.rms)) +
        1.9 * Math.max(0, tv - initial.tv) +
        1.5 * Math.max(0, Math.abs(1 - rms) - Math.abs(1 - initial.rms)) +
        (0.95 * Math.max(0, Math.abs(wanted - target) - Math.abs(mean - target))) /
          Math.max(0.025, low.rms)
      )
    }
  }
}

// Express the two measurements on the same independent derivative axes
// as the response solver. Unit noise is deliberately not phase-locked to
// the material. For a stationary band only its moments should contribute.
function observeShape({ basis, coarse, wave, foot, detail, pitch, spanM, depthM, target }) {
  const large = 64,
    small = 32,
    lanes = 17
  const positions = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]
  const info = { large, small, positions, lanes, target }
  const data = new Float32Array(positions.length * lanes * (large ** 2 + small ** 2))
  let offset = 0
  for (const side of [large, small]) {
    const smallGrid = side === small
    for (const [block, [bx, by]] of positions.entries()) {
      for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
          const i = smallGrid
            ? x + 16 + 64 * bx + 128 * (y + 16 + 64 * by)
            : block * n + (x + 32) + (y + 32) * 128
          const j = smallGrid ? i : i + n
          const unit = smallGrid ? foot : detail
          for (let k = 0; k < 3; k++) {
            const start = offset + 5 + 4 * k
            data[start] = smallGrid
              ? k === 2
                ? coarse[2][4 * i + 3] - 0.5 * coarse[3][4 * i + 3]
                : coarse[2][4 * i + k]
              : basis[7 * i + 3 + k]
            data[start + 1] = wave ? spanM * wave[3 * j + k] : 0
            data[start + 2] = k === 2 ? depthM * unit[3 * i] : (depthM * unit[3 * i + 1 + k]) / pitch
          }
          offset += lanes
        }
    }
  }
  assert.equal(offset, data.length)
  return target.map((_, plane) => study(info, data, plane).normal)
}

// Bias the second fit towards preserving the broad profile. The two
// coefficient limits reflect measured heights, in metres, never UV size.
function heightPower({ dir, id, base, coarse, target, source, old, bank, all, pitch, ratio, taper }) {
  const off = { ...dry, normalSizeM: meter(pitch * 4), normalGain: 0.34 }
  if (
    !target.every(
      (t) => t.bands.normal && t.heightM?.every(Number.isFinite) && t.angle?.every(Number.isFinite),
    )
  )
    return off
  const { filter: kernel, power } = project(old.normal, source.normal, bank, 'normal')
  const { filter, index } = kernel
  const unit = closest(all, filter, ratio)
  const spanM = span(target[0].heightM)
  const waveMeta = taper ? read(join(dir, 'waves', id + '.json')) : null
  const maxSlope = slope(target[0].angle[2])
  const depthM = Math.min(
    1000,
    spanM * 0.87,
    pitch * filter.spacing * 0.95,
    (pitch * 1.56 * maxSlope) / Math.max(kernel.range[2], 1e-6),
  )
  const setup = {
    basis: points(join(dir, 'basis', id + '.bin'), base.windows),
    coarse,
    wave: waveMeta && points(join(dir, 'waves', id + '.bin'), waveMeta.sha),
    foot: unit.foot,
    detail: points(join(dir, 'filters', index + '.bin'), kernel.windows),
    pitch,
    spanM,
    depthM,
    target,
  }
  const response = observeShape(setup)
  const ref = response.map((run) => run([1, 0, 0, 0]))
  const previous = ref[0].angle[2]
  const retain = clamp((Math.sqrt(1 - power) * maxSlope) / slope(previous), taper ? 0.25 : 0.14, 1.16)
  const share = taper ? clamp(((1 - retain) * waveMeta.amplitudeM) / spanM, 0, 0.96) : 0
  const start = [
    retain,
    share,
    clamp((Math.sqrt(power) * maxSlope * pitch) / (depthM * kernel.range[2]), 0, 0.94),
    0,
  ]
  const limits = [
    [taper ? 0.25 : 0.14, 1.16],
    [0, taper ? Math.min(1.2, 1000 / spanM) : 0],
    [0, 1],
    [0, 0],
  ]
  function solve(x) {
    const outcome = response.map((run) => run(x))
    const bias0 = (1 - x[0]) * base.statistics.heightM[2]
    const shift = clamp(0.31 * outcome[0].shift + 0.32 * outcome[1].shift + 0.37 * bias0, -1000, 1000)
    let loss = 0
    for (const [j, z] of outcome.entries()) {
      const before = ref[j]
      const wanted = target[j].heightM
      const height = span(wanted)
      const delta =
        sum(wanted.map((v, k) => Math.abs(z.height[k] + shift - v) * [0.13, 0.34, 0.34, 0.19][k])) /
        height
      const excess = Math.abs(1 - z.rms) - Math.abs(1 - before.rms)
      const shape = delta + 0.42 * Math.abs(1 - span(z.height) / height)
      const lost = Math.max(0, z.tv - before.tv) + 0.44 * Math.max(0, excess)
      const moved = Math.abs(z.height[1] + shift - before.height[1]) / height
      loss += (j ? 0.61 : 1.0) * (z.loss + shape * 0.92 + lost * 2.9 + 0.24 * moved)
    }
    loss += 0.085 * square(x[0] - 1) + 0.05 * square(x[1]) + 0.064 * square(x[2])
    return { loss, shift }
  }
  const fit = refine(start, limits, solve)
  const idle = [1, 0, 0, 0]
  if (solve(idle).loss <= fit.loss + 0.004) return off
  const [gain, w, k] = fit.coefficients
  return {
    normalSizeM: meter(pitch * filter.spacing),
    normalGain: filter.gain,
    normalDepthM: fixed(k * depthM),
    reliefGain: fixed(gain),
    datumM: fixed(fit.shift),
    ...(w > 0 && { restoreM: fixed(spanM * w) }),
  }
}

export function stationaryFitter(previous, dir, taper) {
  const fade = taper ? 0.12 : 0
  const all = powerBank(dir, fade)
  for (const row of all) {
    const low = read(join(dir, 'footprints', row.index + '.json'))
    const pin = low.ranges.find((r) => r.ratio === 8).windows
    row.foot = points(join(dir, 'footprints', row.index + '.bin'), pin)
    row.coarse = rampMoments(row.foot, 128, fade)
  }
  return (id) => {
    const old = original.get(id)
    if (old.metric === 'opening') return {}
    const { target } = read(join(dir, 'response', id + '.json'))
    const measurement = read(join(dir, 'basis', id + '.json'))
    const base = measurement.samples[0]
    const { source, samples } = spectra.get(id)
    assert.deepEqual(
      [measurement.transfer, base.raw, target[0].sourceHash],
      ['checked', samples[1].raw, old.sourceHash],
    )
    const prior = summary.get(id)
    const { meta, tile } = readCandidate(previous, prior.stage, id)
    assert.equal(meta.sha256, prior.raw)
    const pitch = Math.max(old.extentM[0] / old.width, old.extentM[1] / old.height)
    const ratio = Math.max(...old.extentM) / 128 / pitch
    const bank = taper ? all.filter((r) => r.filter.spacing <= ratio * 1.045) : all
    const low = taper ? undefined : colorPenalty(tile.planes[0], base.statistics, target[1], all, ratio)
    const light = lightPower({
      goal: target[0],
      base: base.statistics,
      source: source.luma,
      old: samples[1].luma,
      pitch,
      bank,
      low,
    })
    const shape = heightPower({
      dir,
      id,
      base,
      coarse: tile.planes,
      target,
      source,
      old: samples[1],
      bank,
      all,
      pitch,
      ratio,
      taper,
    })
    const paired = { ...light, ...shape }
    const neutral = {
      ...light,
      ...dry,
      lumaDetail: 0,
      normalGain: shape.normalGain,
      normalSizeM: shape.normalSizeM,
    }
    return {
      paired,
      pigment: { ...neutral, lumaDetail: light.lumaDetail },
      contour: { ...paired, lumaDetail: 0 },
      neutral,
    }
  }
}
