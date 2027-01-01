// Observation of residual height, connected areas and appearance after the structural check.
// Missing physical channels remain unavailable. Do not substitute luminance for height.
import * as a from 'everlight-engine/observation/analysis'
import { materialSpatialSource, materialPattern } from '@everlight/rendering/material'
import { unavailable } from './pbr.mjs'
const h = a.input('h', { quantity: 'height', unit: 'm' })
const v = a.input('v', { quantity: 'ratio', unit: 'normalized' })
const y = a.profile({ ...a.contrast().outputs, luminance: a.moments(v) })
const r = a.profile({ roughness: a.moments(v), heightRoughness: a.correlation(a.pair(h, v)) })
const plan = (p) => {
  const c = a.compile(a.request(p))
  if (!c.ok) throw Error(JSON.stringify(c.error))
  return c.value
}
const light = plan(y),
  rough = plan(r)
// Preserve the registered 04A lag grid separately from the structural peak search.
const lags = [1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64]
const offsets = [0, 1].flatMap((d) => lags.map((k) => (d ? [0, k] : [k, 0])))
const correlations = plan(
  a.profile(
    Object.fromEntries(offsets.map((offset, i) => ['r' + i, a.correlation(a.pair(h, h, { offset }))])),
  ),
)
const signal = (role, unit, value) =>
  value == null ? { role, unit, state: 'need' } : { role, unit, state: 'ok', value }
const widths = { step: 1, size: 3, area: 1, axis: 12, pitch: offsets.length }
export function residuals(reference, candidate) {
  const errors = {}
  for (const [key, length] of Object.entries(widths)) {
    const x = reference[key],
      y = candidate[key]
    let value = null
    if ([x, y].every((v) => v?.length === length && v.every(Number.isFinite))) {
      value =
        key === 'axis'
          ? a.math.distributionDistance(x, y)?.tv
          : x.reduce((sum, t, i) => sum + Math.abs(y[i] - t), 0) / length
    }
    errors['error.' + key] = signal(key, ['step', 'size'].includes(key) ? 'm' : 'normalized', value)
  }
  return errors
}
export async function detail(surface, requested = []) {
  const reason = unavailable(surface, 'height')
  if (reason) return { state: 'need', reason }
  const b = materialSpatialSource(surface, 'height')
  if (b.state !== 'ok') return b
  const h = b.source,
    roi = [[0, 0], h.context.shape]
  const lease = h.pin()
  let sorted, grid
  try {
    const w = lease.read(roi)
    if (w.validity.some((x) => x !== 1) || w.weights?.some((x) => x !== w.weights[0]))
      return { state: 'need', reason: 'completeHeight' }
    grid = {
      width: h.context.shape[0],
      height: h.context.shape[1],
      spacing: h.context.step,
      values: Float64Array.from(w.values),
    }
    sorted = grid.values.slice().sort()
    lease.check()
  } finally {
    lease.release()
  }
  const q = a.math.quantile
  const grains = materialPattern(h, { kind: 'grains', threshold: q(sorted, 0.8), connectivity: 8 })
  const ds = grains.state === 'ok' ? grains.diameterM.sort((x, y) => x - y) : []
  const features = { range: signal('height', 'm', q(sorted, 0.95) - q(sorted, 0.05)) }
  for (const p of [10, 50, 90])
    features['diameter' + p] = signal('diameter', 'm', ds.length ? q(ds, p / 100) : null)
  const signals = {
    step: [features.range.value],
    size: [10, 50, 90].map((p) => features['diameter' + p].value),
  }
  if (requested.includes('error.area') && surface.datum === 'neutral') {
    signals.area = [a.math.threshold(grid, 0).reduce((sum, x) => sum + x, 0) / grid.values.length]
  }
  if (requested.includes('error.axis')) {
    const { x, y, magnitude } = a.math.gradient(grid, 'valid')
    const angles = Float64Array.from(x.values, (v, i) => Math.atan2(y.values[i], v))
    signals.axis = a.math.orientation(angles, magnitude.values, 12, true).mass
  }
  if (requested.includes('error.pitch') && grid.width > 64 && grid.height > 64) {
    const r = await a.execute(correlations, { h }, { share: false })
    if (!r.ok) throw Error(JSON.stringify(r.error))
    signals.pitch = offsets.map((_, i) => {
      const row = r.value.features['r' + i]
      return row.state === 'ok' ? row.value : null
    })
  }
  for (const [channel, compiled] of [
    ['luminance', light],
    ['roughness', rough],
  ]) {
    const src = unavailable(surface, channel) ? null : materialSpatialSource(surface, channel)
    let f
    if (src?.state === 'ok') {
      const result = await a.execute(compiled, { h, v: src.source, roi })
      if (!result.ok) throw Error(JSON.stringify(result.error))
      f = result.value.features
    }
    for (const output of compiled.features) {
      const row = f?.[output]
      features[output] = signal(
        output,
        'normalized',
        row?.state === 'ok' && !row.excluded ? row.value : null,
      )
    }
    const value = f?.[channel]
    features[channel + 'SD'] = signal(
      channel + 'SD',
      'normalized',
      value?.state === 'ok' && !value.excluded ? value.details.standardDeviation : null,
    )
  }
  return { state: 'ok', features, signals }
}
export async function details(reference, candidate, policy) {
  const out = {},
    signals = {}
  const requested =
    policy == null
      ? []
      : a.evaluationSchema
          .parse(policy)
          .checks.flatMap((c) => [c.from, c.reference])
          .map((name) => name?.replace(/^change\./, 'error.'))
  if (
    reference.boundary !== 'valid' ||
    candidate.boundary !== 'valid' ||
    [0, 1].some((i) => (reference.origin?.[i] ?? 0) !== (candidate.origin?.[i] ?? 0)) ||
    !reference.samples.extentM ||
    !candidate.samples.extentM ||
    ['width', 'height'].some((k) => reference.samples[k] !== candidate.samples[k]) ||
    !reference.samples.extentM.every((v, i) => v === candidate.samples.extentM[i])
  )
    return { state: 'need', reason: 'alignment' }
  for (const [prefix, surface] of [
    ['reference', reference],
    ['candidate', candidate],
  ]) {
    const result = await detail(surface, requested)
    if (result.state !== 'ok') return result
    signals[prefix] = result.signals
    for (const [key, row] of Object.entries(result.features)) out[prefix + '.' + key] = row
  }
  const errors = residuals(signals.reference, signals.candidate)
  for (const key of requested) if (Object.hasOwn(errors, key)) out[key] = errors[key]
  return { state: 'ok', inputs: out }
}
