// Reusable observation over complete, registered material windows. Only aggregate results leave this host.
import * as a from 'everlight-engine/observation/analysis'
import {
  importMaterialChannel,
  materialNormalDistribution,
  materialSpatialSource,
} from '@everlight/rendering/material'

const ratio = (key) => a.input(key, { quantity: 'ratio', unit: 'normalized' })
const height = a.input('h', { quantity: 'height', unit: 'm' })
const tilt = a.input('tilt', { quantity: 'angle', unit: 'rad' })
const roughness = ratio('r')
const colors = ['red', 'green', 'blue']
const terms = {
  roughnessContrast: a.tails(a.pair(height, roughness)),
  luminanceRoughness: a.correlation(a.pair(ratio('y'), roughness)),
  normalTilt: a.moments(tilt),
  tiltRoughness: a.correlation(a.pair(tilt, roughness)),
  ...Object.fromEntries(colors.map((name) => [name, a.moments(ratio(name))])),
}
/** Extend these outputs or persist a.request(pbrProfile). Bind tilt as an angle in radians. */
export const pbrProfile = a.profile(terms)

export function unavailable(surface, channel) {
  const { coverage, samples } = surface
  if (
    coverage &&
    (coverage.length !== samples.width * samples.height ||
      Array.prototype.some.call(coverage, (x) => x !== 1))
  )
    return 'coverage'
  if (!channel) return
  if (surface.evidence?.[channel] === 'estimated') return 'estimated'
  const mask = surface.validity?.[channel]
  if (
    mask &&
    (mask.length !== surface.samples.width * surface.samples.height ||
      Array.prototype.some.call(mask, (x) => x !== 1))
  )
    return 'incomplete'
}
export function aligned(left, right) {
  const x = left.samples,
    y = right.samples
  return (
    left.boundary === 'valid' &&
    right.boundary === 'valid' &&
    x.width === y.width &&
    x.height === y.height &&
    x.extentM?.length === 2 &&
    y.extentM?.length === 2 &&
    x.extentM.every(
      (v, i) => v === y.extentM[i] && (left.origin?.[i] ?? 0) === (right.origin?.[i] ?? 0),
    ) &&
    (!left.datum || !right.datum || left.datum === right.datum)
  )
}
const plans = new Map()
function compile(ids) {
  const key = ids.join(',')
  if (!plans.has(key)) {
    const result = a.compile(a.request(pbrProfile, ids))
    if (!result.ok) throw Error(JSON.stringify(result.error))
    plans.set(key, result.value)
  }
  return plans.get(key)
}
export function pbrBindings(surface, { rgb = true } = {}) {
  const { width, height, extentM, color, normal } = surface.samples
  const bindings = {},
    missing = {}
  function derived(role, values, quantity = 'ratio', unit = 'normalized') {
    bindings[role] = a.grid({
      width,
      height,
      values,
      role,
      unit,
      quantity,
      commit: surface.commit,
      boundary: surface.boundary,
      origin: surface.origin,
      step: [extentM[0] / width, extentM[1] / height],
      evidence: 'derived',
    })
  }
  for (const [name, role] of Object.entries({ h: 'height', r: 'roughness', y: 'luminance' })) {
    missing[name] = unavailable(surface, role)
    if (missing[name]) continue
    const bound = materialSpatialSource(surface, role)
    if (bound.state === 'ok') bindings[name] = bound.source
    else missing[name] = bound.reason
  }
  if (bindings.y && rgb) {
    const rgba = new Float64Array(4 * width * height)
    for (let i = 0; i < width * height; i++)
      for (let k = 0; k < 3; k++) rgba[4 * i + k] = color[3 * i + k]
    for (const name of colors) {
      derived(
        name,
        importMaterialChannel(
          width,
          height,
          rgba,
          name,
          surface.colorEncoding === 'linear' ? 'float' : 'srgb8',
        ),
      )
    }
  } else for (const name of colors) missing[name] = missing.y
  let distribution
  missing.tilt = ['normalX', 'normalY', 'normalZ']
    .map((role) => unavailable(surface, role))
    .find(Boolean)
  if (!missing.tilt) {
    const n = materialNormalDistribution(surface, 12, 16)
    if (n.state === 'ok') {
      distribution = [...n.massM2, n.poleM2]
      derived(
        'tilt',
        Float64Array.from({ length: width * height }, (_, i) =>
          Math.atan2(Math.hypot(normal[3 * i], normal[3 * i + 1]), normal[3 * i + 2]),
        ),
        'angle',
        'rad',
      )
    } else missing.tilt = n.reason
  }
  return { bindings, missing, distribution }
}
async function observe(surface) {
  const { bindings, missing, distribution } = pbrBindings(surface)
  const skipped = {}
  const ids = Object.keys(terms).filter((id) => {
    const reason = compile([id])
      .required.map((name) => missing[name])
      .find(Boolean)
    if (reason) skipped[id] = { state: 'need', reason }
    return !reason
  })
  if (!ids.length) return { features: skipped, distribution }
  const result = await a.execute(compile(ids), bindings, { share: false })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return { features: { ...skipped, ...result.value.features }, distribution }
}

function row(id, reference, candidate, reason) {
  const unit = id === 'normalTilt' ? 'rad' : 'normalized'
  const delta = reference === null || candidate === null ? null : candidate - reference
  return {
    id,
    unit,
    reference,
    candidate,
    delta,
    distance: delta === null ? null : Math.abs(delta),
    ...(delta === null ? { state: 'need', reason: reason ?? 'missingChannel' } : { state: 'ok' }),
  }
}

/** Compare matched PBR channels. The normal histogram is reduced to TV against its zero-error target. */
export async function pbrResiduals(reference, candidate) {
  if (!aligned(reference, candidate)) return { state: 'need', reason: 'alignment', rows: [] }
  // Even implicit and explicit full coverage have different grid weight metadata. Normalize only that case.
  if ([reference, candidate].some((s) => unavailable(s)))
    return { state: 'need', reason: 'coverage', rows: [] }
  const [ref, got] = await Promise.all(
    [reference, candidate].map((s) => observe({ ...s, coverage: undefined })),
  )
  const value = (f) => (f?.state === 'ok' && !f.excluded ? f.value : null)
  const rows = Object.keys(terms).map((id) => {
    const x = ref.features[id],
      y = got.features[id]
    return row(id, value(x), value(y), x?.reason ?? y?.reason)
  })
  const tv =
    ref.distribution && got.distribution
      ? a.math.distributionDistance(ref.distribution, got.distribution)?.tv
      : null
  rows.push(
    row(
      'normalTV',
      ref.distribution ? 0 : null,
      tv ?? null,
      ref.features.normalTilt.reason ?? got.features.normalTilt.reason,
    ),
  )
  return { state: rows.some((r) => r.state === 'ok') ? 'ok' : 'need', rows }
}
