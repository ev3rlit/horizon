// Compact feedback over the host's measured windows. A producer never supplies a score or a previous result.
import * as a from 'everlight-engine/observation/analysis'
import { materialSpatialSource, fitMaterial } from '@everlight/rendering/material'
import { details } from './detail.mjs'
import { pbrResiduals, unavailable } from './pbr.mjs'
import { observeConditions } from './conditions.mjs'

function paired(id, unit, reference, candidate) {
  const ready = Number.isFinite(reference) && Number.isFinite(candidate)
  const delta = ready ? candidate - reference : null
  return {
    id,
    unit,
    state: ready ? 'ok' : 'need',
    reference: reference ?? null,
    candidate: candidate ?? null,
    delta,
    distance: ready ? Math.abs(delta) : null,
  }
}

// A large positive shift gain can pass the presence test but still overstate the bond.
// The signed rows allow two-sided tolerances without forcing a pattern on a stochastic field.
export function geometryRows(reference, candidate) {
  const rows = [paired('geometry.anisotropy', 'normalized', reference.anisotropy, candidate.anisotropy)]
  for (const key of ['rows', 'columns'])
    if (reference.shift)
      rows.push(paired('geometry.' + key, 'normalized', reference.shift[key], candidate.shift?.[key]))
  for (const [i, x] of reference.axes.entries()) {
    const y = candidate.axes[i]
    rows.push(paired('geometry.lines' + i, 'normalized', x.lines, y.lines))
    if (x.pitch) rows.push(paired('geometry.pitch' + i, 'm', x.pitch.m, y.pitch?.m))
  }
  return rows
}

async function bands(a0, b0, role) {
  function bind(surface) {
    const reason = unavailable(surface, role)
    return reason ? { state: 'need', reason } : materialSpatialSource(surface, role)
  }
  const x = bind(a0),
    y = bind(b0)
  if (x.state !== 'ok' || y.state !== 'ok')
    return ['micro', 'meso', 'macro'].map((id) => ({
      ...paired('scale.' + role + '.' + id, role === 'height' ? 'm' : 'normalized', null, null),
      reason: x.reason ?? y.reason,
    }))
  const result = await a.scaleResiduals(x.source, y.source)
  return result.rows.map((row) => ({ ...row, id: 'scale.' + role + '.' + row.id }))
}

export async function feedback(reference, candidate, policy, target, observed, anchor, probes) {
  if (reference.datum !== candidate.datum) return { state: 'need', reason: 'heightDatum' }
  const m = await details(reference, candidate, policy)
  if (m.state !== 'ok') return m
  const { inputs } = m
  const rows = []
  for (const [k, signal] of Object.entries(inputs)) {
    // The registered primary errors and normal TV have a zero target. A difference
    // between two distances is not a distance between the underlying distributions.
    if (k.startsWith('error.')) {
      rows.push({
        ...paired(k.slice(6), signal.unit, signal.state === 'ok' ? 0 : null, signal.value),
        kind: 'distance',
      })
      continue
    }
    if (!k.startsWith('reference.')) continue
    const id = k.slice('reference.'.length)
    rows.push(paired(id, signal.unit, signal.value, inputs['candidate.' + id]?.value))
  }
  rows.push(...geometryRows(target, observed))
  for (const name of ['height', 'luminance', 'roughness'])
    rows.push(...(await bands(reference, candidate, name)))
  const pbr = await pbrResiduals(reference, candidate)
  if (!pbr.rows.length) return { state: 'need', reason: pbr.reason }
  for (const r of pbr.rows)
    rows.push({ ...r, id: 'pbr.' + r.id, ...(r.id === 'normalTV' && { kind: 'distance' }) })

  if (probes) {
    const ref = probes.reference
    const got = await observeConditions(candidate, probes.options)
    if (ref.state !== 'ok' || got.state !== 'ok')
      return { state: 'need', reason: ref.reason ?? got.reason }
    for (const [id, x] of Object.entries(ref.rows)) {
      const y = got.rows[id]
      const { value: a, unit, ...left } = x
      const { value: b, unit: candidateUnit, ...right } = y
      if (candidateUnit !== unit) throw Error('Incompatible observation unit')
      rows.push({
        ...paired(id, unit, a, b),
        support: { reference: left, candidate: right },
        ...((x.reason || y.reason) && { reason: x.reason ?? y.reason }),
      })
    }
  }
  const previous = new Map(anchor?.rows?.map((r) => [r.id, r]))
  for (const row of rows) {
    const { id, unit } = row
    const before = previous.get(id)
    const comparable = before?.state === 'ok' && row.state === 'ok' && unit === before.unit
    row.change = comparable ? row.distance - before.distance : null
    row.drift = comparable && row.kind !== 'distance' ? Math.abs(row.candidate - before.candidate) : null
    for (const [prefix, value] of [
      ['reference', row.reference],
      ['candidate', row.candidate],
      ['error', row.distance],
      ['change', row.change],
      ['drift', row.drift],
    ]) {
      const k = prefix + '.' + id
      // Keep the original roles and units for existing detail() observations.
      if (!Object.hasOwn(inputs, k))
        inputs[k] =
          Number.isFinite(value) && (prefix === 'reference' || row.state === 'ok')
            ? { state: 'ok', unit, role: id, value }
            : { state: 'need', unit, role: id }
    }
  }
  return { state: 'ok', rows, inputs }
}

// Calibration is opt-in and returned as a proposal. The fitted curves cannot add variation
// to a constant mask. Only the four scalar/curve fields understood by calibrate@1 leave the host.
export function calibration(reference, candidate) {
  for (const surface of [reference, candidate]) {
    if (surface.colorEncoding !== 'linear' || !surface.samples.color || !surface.samples.roughness)
      return { state: 'need', reason: 'linearColorAndRoughness' }
    const reason = unavailable(surface, 'luminance') ?? unavailable(surface, 'roughness')
    if (reason) return { state: 'need', reason }
  }
  const pick = ({ samples: { width, height, color, roughness, extentM } }) => ({
    width,
    height,
    color,
    roughness,
    extentM,
  })
  const { warnings, ...fit } = fitMaterial(pick(reference), pick(candidate))
  if (![fit.saturation, ...fit.gains].every((x) => Number.isFinite(x) && x >= 0))
    return { state: 'need', reason: 'invalidTransfer', warnings }
  return { state: 'ok', fit, warnings }
}
