// The last three structural controls of proposal 7 are evaluated against
// the same fitted substrate. A light application and a signed step can be
// substituted independently. They use no per-pixel or per-cell look-up data.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { read } from '../improvement/reference.mjs'
import { fixed } from '../improvement/structure.mjs'
import { original } from './prior.mjs'
import { clamp } from './fit.mjs'
const blend = (a, b, w) => a.map((v, j) => fixed(clamp(v + w * (b[j] - v))))
const ramp = (p, k) => [blend(p.average, p.low, k), p.average, blend(p.average, p.high, k)]

export function inferRegion(detail, survey, goal, previous) {
  const { region, faces, roles } = survey
  const layout = detail.registration
  if (previous.metric === 'opening') return null
  const validHeight = region && goal.heightM && !previous.source.negativeZ
  const span = validHeight ? goal.heightM[3] - goal.heightM[0] : 0
  if (layout?.courses) {
    assert.ok(faces && faces.pieces >= 2)
    const paint = faces.paint
    const share = faces.between / Math.max(1e-7, goal.rms)
    // Face variation is drawn from uniform cell ids. The lower/upper
    // reference swatches are already trimmed conditional means.
    const pigment = paint
      ? {
          run: { period: paint.period, width: paint.width },
          colors: [paint.dark, faces.average, paint.bright],
          share: fixed(clamp(0.57 + 0.35 * paint.explained, 0.58, 0.92)),
        }
      : {
          colors: ramp(faces, clamp(1.1 + 0.4 * share, 1.07, 1.65)),
          share: fixed(clamp(0.33 + 0.33 * share + 0.15 * detail.lumaDetail, 0.31, 0.76)),
        }
    const step = layout.courses.reliefM
    // Preserve the measured macroscopic recess even if the normal fit
    // attenuated the underlying bevel and wear. Never blindly add it twice.
    const depthM = fixed(clamp(step * (1 - detail.reliefGain), -0.67 * span, 0.67 * span))
    return { source: 'course', pigment, depthM }
  }
  if (roles[1] === 'fissure' && layout?.elongation) {
    const dark = goal.mean.map((c) => fixed(clamp((c * goal.light[0]) / Math.max(1e-5, goal.light[2]))))
    return {
      source: 'channel',
      pigment: { colors: [goal.mean, blend(goal.mean, dark, 0.6), dark], share: 0.65 },
      depthM: fixed(-0.116 * span),
    }
  }
  if (!validHeight || !span || region.stdH < 1e-7 || Math.abs(region.correlation) < 0.32) return null
  const correlation = Math.abs(region.correlation)
  const step = Math.min(0.36 * span, Math.max(0, region.heights[3] - region.heights[0]) * 0.34)
  return {
    source: 'body',
    pigment: {
      colors: ramp(region, 1.08),
      share: fixed(0.27 + 0.31 * correlation),
    },
    depthM: fixed(step),
  }
}

export function regionalFitter(folder) {
  return (id) => {
    const profile = read(join(folder, 'regions', id + '.json'))
    const goal = read(join(folder, 'input', id + '.json'))
    const previous = original.get(id)
    for (const record of [profile, goal])
      assert.deepEqual(
        [record.id, record.sourceHash, record.basisHash],
        [id, previous.sourceHash, previous.basisHash],
      )
    const { params } = read(join(folder, 'p7/paired', id + '.json'))
    const zone = inferRegion(params, profile, goal, previous)
    if (!zone) return {}
    const { source, pigment, depthM } = zone
    const lighting = { ...params, region: { source, pigment } }
    const geometry = { ...params }
    if (depthM) {
      const refRange = goal.heightM[3] - goal.heightM[0]
      const retention = clamp(1 - (0.39 * Math.abs(depthM)) / refRange, 0.69, 1)
      // A newly retained step consumes part of the existing height variance.
      // Scale only the slope and height terms; colour remains identical.
      if (geometry.foundation)
        geometry.foundation = {
          ...geometry.foundation,
          amplitudeM: fixed(retention * geometry.foundation.amplitudeM),
        }
      geometry.normalDepthM = fixed(retention * geometry.normalDepthM)
      geometry.region = { source, depthM }
    }
    return {
      paired: depthM ? { ...geometry, region: zone } : lighting,
      pigment: lighting,
      contour: geometry,
      neutral: params,
    }
  }
}
