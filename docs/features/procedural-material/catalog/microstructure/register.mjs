// Convert physical observations to ordinary function arguments. No phase,
// pixel position, asset name or material-specific lookup is a generation rule.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixed } from '../improvement/structure.mjs'
import { read } from '../improvement/reference.mjs'
import { original } from './prior.mjs'
import { clamp, dry } from './fit.mjs'

const interval = (m) => fixed(clamp(m, 1e-5, 1e5))
export function registration(scan, target, geometry) {
  const [role] = scan.roles
  const { width, height, extentM } = geometry
  if (geometry.metric === 'opening' || role === 'herringbone' || role === 'basket') return undefined
  const row = scan[scan.axis],
    cross = scan.cross
  const bonded = role === 'joint'
  const reliable = row.cycles >= 2 && row.contrast >= 8 && row.fundamental > 0.035
  const lines =
    reliable &&
    (bonded
      ? row.score >= 0.104
      : row.score >= 0.205 && (scan.coherence > 0.24 || (cross.score > 0.13 && cross.coherence > 0.6)))
  if (!lines) {
    // A directional patch is still a continuous patch. Do not infer a lattice
    // from a dominant angle or a weak projected peak.
    if (role !== 'patch' || scan.coherence < 0.105) return undefined
    return {
      direction: fixed(scan.angle),
      elongation: fixed(clamp(((1 + scan.coherence) / (1 - scan.coherence)) * 1.28, 1, 7)),
    }
  }
  const pivot = scan.axis === 'x' ? Math.PI / 2 : 0
  const period = scan.heightM
  const px = scan.axis === 'x' ? extentM[0] / width : extentM[1] / height
  const namedWidth =
    !!scan.widthM &&
    cross.score > 0.075 &&
    cross.coherence > 0.5 &&
    (bonded || (cross.score >= row.score * 0.44 && cross.cycles >= 3))
  const ratio = scan.widthM / period
  const blocks = namedWidth && ratio >= 0.23 && ratio <= 9
  const along = blocks ? scan.widthM : bonded ? period * 2.8 : Math.max(...extentM) * 3.5
  const smaller = Math.min(along, period)
  // Central differences extend two samples to either side of a sharp seam.
  const widthM = clamp(Math.hypot(scan.width * period, px) - 2.1 * px, 0.027 * smaller, 0.2 * smaller)
  const gapM = interval(widthM * 0.5)
  const bevelM = interval(Math.max(px * 1.05, widthM * 0.5))
  const chipM = interval(Math.min(bevelM * 0.23, period * 0.012))
  const shift =
    !blocks || cross.stagger === null
      ? 0
      : cross.stagger > 0.43
        ? 0.5
        : cross.stagger < 0.08
          ? 0
          : fixed(cross.stagger)
  const deficit = clamp(scan.shade, -1.3, 0.96)
  const weight = clamp(Math.abs(deficit) * 1.37 + 0.32, 0.3, 1)
  const y = target.mean[0] * 0.2126 + target.mean[1] * 0.7152 + target.mean[2] * 0.0722
  const seam = target.mean.map((c) => fixed(clamp((0.74 * c + 0.26 * y) * (1 - deficit))))
  const span = target.heightM ? target.heightM[3] - target.heightM[0] : 0
  const edge = clamp(scan.depthM ?? 0, -span * 0.96, span * 0.96)
  const reliefShare = !span || !edge ? 1 : clamp(1 - (Math.abs(edge) * 0.72) / span, 0.29, 0.99)
  // The long dimension of the grain runs along local Y. Laid courses use
  // the local X axis, so orient the common sample frame once.
  const direction = fixed(pivot + (bonded ? 0 : Math.PI / 2))
  return {
    direction,
    courses: {
      widthM: interval(along),
      heightM: interval(period),
      gapM,
      bevelM,
      chipM,
      shift,
      ink: fixed(weight),
      seam,
      reliefM: fixed(edge),
      reliefShare: fixed(reliefShare),
    },
  }
}

export function measuredLayout(work, id) {
  const evidence = read(join(work, 'layout', id + '.json'))
  const old = original.get(id)
  const target = read(join(work, 'input', id + '.json'))
  for (const obj of [target, evidence])
    assert.deepEqual([obj.sourceHash, obj.basisHash], [old.sourceHash, old.basisHash])
  return registration(evidence, target, old)
}

export function structuralFitter(work) {
  return (id) => {
    const layout = measuredLayout(work, id)
    if (!layout) return {}
    const { width, height, extentM } = original.get(id)
    const pitch = Math.max(extentM[0] / width, extentM[1] / height)
    const mean = read(join(work, 'input', id + '.json')).mean
    const pigment = [0.15, 1, 1.85].map((s) => mean.map((c) => fixed(clamp(s * c))))
    return {
      registered: {
        registration: layout,
        lumaSizeM: interval(3.3 * pitch),
        lumaGain: 0.34,
        lumaDetail: 0,
        pigment,
        normalSizeM: interval(5.9 * pitch),
        normalGain: 0.34,
        ...dry,
      },
    }
  }
}
