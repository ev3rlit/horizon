// CPU development workbench only. The portable graph never references a chart, pixel array or rig.
import { z } from 'zod'
import * as a from 'everlight-engine/observation/analysis'
import { materialSpatialSource } from '@everlight/rendering/material'
import { captures } from '../../docs/features/procedural-material/catalog/improvement/light.mjs'
import { pbrBindings, unavailable } from './pbr.mjs'

const presets = { diffuse: 'diffuse', directional: 'directional', studio: 'hdri' }
const slot = z.enum(['h', 'y', 'tilt', 'r'])
const region = z.strictObject({
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/),
  where: z
    .array(a.conditionSchema.refine((c) => slot.safeParse(c.input).success))
    .min(1)
    .max(8),
})
export const observationSchema = z
  .strictObject({
    regions: z.array(region).max(12).default([]),
    lights: z
      .array(z.enum(Object.keys(presets)))
      .max(3)
      .default([]),
    edgeFraction: z.number().positive().max(1).default(0.1),
    minSamples: z.int().min(2).default(16),
  })
  .refine(
    (p) =>
      (p.regions.length || p.lights.length) &&
      new Set(p.regions.map((r) => r.id)).size === p.regions.length &&
      new Set(p.lights).size === p.lights.length,
    'Supply distinct regions or lights',
  )

const ratio = (name) => a.input(name, { quantity: 'ratio', unit: 'normalized' })
const h = a.input('h', { quantity: 'height', unit: 'm' }),
  r = ratio('r'),
  y = ratio('y')
const tilt = a.input('tilt', { quantity: 'angle', unit: 'rad' })
const correlate = (x, z) => a.correlation(a.pair(x, z))
const moments = {
  height: h,
  luminance: y,
  roughness: r,
  tilt,
  normalX: ratio('normalX'),
  normalY: ratio('normalY'),
}
const unitOf = (id) => (id === 'height' ? 'm' : id === 'tilt' ? 'rad' : 'normalized')
const need = (reason) => ({ reason })
const metric = (value, unit = 'normalized', info = {}) =>
  Number.isFinite(value)
    ? { state: 'ok', value, unit, ...info }
    : { state: 'need', value: null, unit, reason: 'unavailable', ...info }

function render(surface, bindings, missing, lights) {
  const { samples, normalY, colorEncoding } = surface
  const { width, height, extentM } = samples
  const reason =
    missing.y ??
    missing.tilt ??
    missing.r ??
    unavailable(surface, 'metallic') ??
    (normalY !== 'up'
      ? 'normalAxis'
      : colorEncoding !== 'linear'
        ? 'colorTransfer'
        : !samples.metallic
          ? 'metallic'
          : undefined)
  if (reason) {
    for (const name of lights) missing[name] = reason
    return {}
  }
  const metal = materialSpatialSource(surface, 'metallic')
  if (metal.state !== 'ok') {
    for (const name of lights) missing[name] = metal.reason
    return {}
  }
  const views = captures(samples)
  const planes = {}
  for (const name of lights) {
    const rgb = views[presets[name]]
    const values = Float64Array.from(
      { length: width * height },
      (_, i) => rgb[3 * i] * 0.2126 + rgb[3 * i + 1] * 0.7152 + rgb[3 * i + 2] * 0.0722,
    )
    const spacing = [extentM[0] / width, extentM[1] / height]
    planes[name] = { width, height, spacing, values }
    bindings[name] = a.grid({
      width,
      height,
      values,
      step: spacing,
      boundary: surface.boundary,
      origin: surface.origin,
      commit: surface.commit,
      role: name,
      quantity: 'ratio',
      unit: 'normalized',
      encoding: 'cpu-plane-v1-display-Y',
      evidence: 'derived',
    })
  }
  return planes
}

// Do not turn a missing channel into zero or discard independent measurements with it.
function population(lights, missing) {
  const fields = { ...moments, ...Object.fromEntries(lights.map((k) => [k, ratio(k)])) }
  const terms = {
    ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, a.moments(v)])),
    heightRoughness: correlate(h, r),
    tiltRoughness: correlate(tilt, r),
    luminanceRoughness: correlate(y, r),
    heightLuminance: correlate(h, y),
  }
  const profile = a.profile(terms)
  const compile = (ids) => {
    const plan = a.compile(a.request(profile, ids))
    if (!plan.ok) throw Error(JSON.stringify(plan.error))
    return plan.value
  }
  const skipped = {}
  const ids = Object.keys(terms).filter((k) => {
    const absent = compile([k])
      .required.map((x) => missing[x])
      .find(Boolean)
    if (absent) skipped[k] = absent
    return !absent
  })
  return { plan: ids.length ? compile(ids) : null, fields, terms, skipped }
}

async function regions(probes, bindings, missing, rows) {
  const { plan, fields, terms, skipped } = population(probes.lights, missing)
  for (const { id, where } of probes.regions) {
    const prefix = 'region.' + id + '.'
    const absent = where.map((c) => missing[c.input]).find(Boolean)
    const result =
      !plan || absent
        ? need(absent ?? 'missingChannel')
        : await a.conditionalDescriptor(plan, bindings, where)
    const few = result.selected < probes.minSamples
    const info = result.reason ? need(result.reason) : { n: result.selected, eligible: result.eligible }
    rows[prefix + 'share'] = metric(result.selected / result.eligible, 'normalized', info)
    for (const k of Object.keys(terms)) {
      const f = result.descriptor?.features[k]
      const reason = result.reason ?? skipped[k] ?? (few ? 'support' : f?.reason)
      const valid = !reason && f?.state === 'ok'
      const metadata = reason ? { ...info, reason } : info
      rows[prefix + k] = metric(valid ? f.value : null, unitOf(k), metadata)
      if (Object.hasOwn(fields, k))
        rows[prefix + k + 'SD'] = metric(valid ? f.details.standardDeviation : null, unitOf(k), metadata)
    }
  }
}

async function lightsOf(probes, planes, bindings, missing, rows, heightValues) {
  for (const name of probes.lights) {
    const prefix = 'render.' + name + '.'
    const plane = planes[name]
    const bands = plane ? await a.scaleDescriptor(bindings[name]) : need(missing[name])
    rows[prefix + 'mean'] = metric(
      plane ? a.math.moments(plane).mean : null,
      'normalized',
      plane ? {} : need(missing[name]),
    )
    for (const k of ['micro', 'meso', 'macro'])
      rows[prefix + k] = metric(
        bands.descriptor?.features[k]?.value,
        'normalized',
        bands.reason ? need(bands.reason) : {},
      )
    for (const [axis, label] of ['X', 'Y'].entries()) {
      const lines = plane ? a.math.lineSupport(plane, axis) : need(missing[name])
      rows[prefix + 'lines' + label] = metric(
        lines.value,
        'normalized',
        lines.reason ? need(lines.reason) : {},
      )
      const response =
        !plane || !bindings.h
          ? need(missing[name] ?? missing.h)
          : a.math.edgeResponse({ ...plane, values: heightValues }, plane, axis, probes.edgeFraction)
      const { count, nonzero, tied, cut } = response
      const valid = response.state === 'ok' && nonzero >= probes.minSamples
      rows[prefix + 'edge' + label] = metric(
        valid ? response.value : null,
        'normalized',
        response.reason
          ? need(response.reason)
          : { n: count, nonzero, tied, cutM: cut, ...(!valid && need('support')) },
      )
    }
  }
}

/** Evaluate each material on its own support, with the same physical thresholds on both sides. */
export async function observeConditions(surface, options) {
  const probes = observationSchema.parse(options)
  if (surface.boundary !== 'valid' || !surface.samples.extentM)
    return { state: 'need', reason: 'alignment' }
  if (unavailable(surface)) return { state: 'need', reason: 'coverage' }
  const input = { ...surface, coverage: undefined }
  const { bindings, missing } = pbrBindings(input, { rgb: false })
  const rows = {}
  if (probes.regions.length) {
    for (const name of ['normalX', 'normalY']) {
      if (missing.tilt) {
        missing[name] = missing.tilt
        continue
      }
      const normal = materialSpatialSource(input, name)
      if (normal.state === 'ok') bindings[name] = normal.source
      else missing[name] = normal.reason
    }
  }
  const planes = probes.lights.length ? render(input, bindings, missing, probes.lights) : {}
  if (probes.regions.length) await regions(probes, bindings, missing, rows)
  if (probes.lights.length)
    await lightsOf(probes, planes, bindings, missing, rows, input.samples.heightM)
  return { state: 'ok', rows }
}
