// Shared observation and evaluation for small, physically registered 2D material windows.
// This module knows neither an asset catalogue nor a generator vocabulary.
import * as a from 'everlight-engine/observation/analysis'
import { materialSpatialSource } from '@everlight/rendering/material'

const h = a.input('h', { quantity: 'height', unit: 'm' })
const offsets = [1, 2, 4, 8, 16, 32]
const lags = Array.from({ length: 44 }, (_, k) => k + 1)
export const survey = a.request(a.profile({ ...a.structure(h, lags).outputs, shape: a.moments(h) }))
const unwrap = (result) => {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const plan = unwrap(a.compile(survey))
export const limits = Object.freeze({
  correlation: 0.1,
  prominence: 0.05,
  harmonic: 0.2,
  support: 0.3,
  lineError: 0.22,
  tensorError: 0.18,
  scaleError: 0.18,
  periodError: 0.2,
  shiftEvidence: 0.05,
  shiftRequired: 0.025,
  skewEvidence: 0.5,
  weakAxis: 0.1,
  maxExtraPeak: 0.7,
})
const average = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length

// Peaks need a trough on both sides and support near a second cycle.
// A large positive correlation on a slowly decaying curve is not a period.
export function repetition(series, step) {
  const peaks = []
  for (let k = 2; k < series.length - 1; k++) {
    const r = series[k]
    if (!(r >= limits.correlation && r > series[k - 1] && r >= series[k + 1])) continue
    const span = Math.max(2, Math.floor(k / 2))
    const left = Math.min(...series.slice(k - span, k)),
      right = Math.min(...series.slice(k + 1, k + span + 1))
    const prominence = r - Math.max(left, right)
    if (prominence >= limits.prominence) peaks.push({ cells: k, m: k * step, r, prominence })
  }
  const pitch =
    peaks.find((p) =>
      peaks.some(
        (q) =>
          q.cells > p.cells && Math.abs(q.cells - 2 * p.cells) <= Math.max(1, limits.harmonic * p.cells),
      ),
    ) ?? null
  return { pitch, peaks: peaks.slice(0, 4) }
}
function shifts(x, y) {
  const acrossX = Math.round(x / 2),
    acrossY = Math.round(y / 2)
  const at = (dx, dy) => a.correlation(a.pair(h, h, { offset: [dx, dy] }))
  return a.request(
    a.profile({
      rowsStraight: at(0, y),
      rowsShifted: at(acrossX, y),
      columnsStraight: at(x, 0),
      columnsShifted: at(x, acrossY),
    }),
  )
}
// Read no pixels into the feedback record. Full descriptors stay on the observation side.
export async function observeStructure(surface) {
  const input = materialSpatialSource(surface, 'height')
  if (input.state !== 'ok') return input
  const source = input.source,
    c = source.context
  if (c.axisUnit !== 'm' || c.boundary !== 'valid' || c.shape.some((n) => n < 2 * lags.length))
    return { state: 'need', reason: 'window' }
  const execute = async (p) =>
    unwrap(await a.execute(p, { h: source }, { share: false, budget: 64 * 1024 * 1024 }))
  const descriptor = await execute(plan)
  const f = descriptor.features
  const unavailable = Object.values(f).find((x) => x.state !== 'ok')
  if (unavailable) return { state: 'need', reason: unavailable.reason }
  const axes = [0, 1].map((axis) => {
    const r = [1, ...lags.map((k) => f['lag' + axis + '_' + k].value)]
    const lines = f['lines' + axis]
    return {
      axis: c.axes[axis],
      stepM: c.step[axis],
      lines: lines.value,
      share: lines.details.share,
      peak: lines.details.peak,
      r: offsets.map((k) => r[k]),
      ...repetition(r, c.step[axis]),
    }
  })
  let shift = null
  if (axes.every((x) => x.pitch)) {
    const request = shifts(axes[0].pitch.cells, axes[1].pitch.cells)
    const t = (await execute(unwrap(a.compile(request)))).features
    if (Object.values(t).some((x) => x.state !== 'ok')) return { state: 'need', reason: 'shift' }
    shift = {
      rows: t.rowsShifted.value - t.rowsStraight.value,
      columns: t.columnsShifted.value - t.columnsStraight.value,
    }
  }
  const { orientation, anisotropy } = f.direction.details
  return {
    state: 'ok',
    shape: c.shape,
    axes,
    normalDeg: orientation === null ? null : (orientation * 180) / Math.PI,
    anisotropy,
    offsets,
    shift,
    skewness: f.shape.details.skewness,
    kurtosis: f.shape.details.kurtosis,
  }
}

const tensor = (s) => {
  const angle = ((s.normalDeg ?? 0) * Math.PI) / 90
  return [s.anisotropy * Math.cos(angle), s.anisotropy * Math.sin(angle)]
}
// The same required checks gate a skeleton and the final graph. No pigment or depth term can buy a pass.
export function checkStructure(reference, candidate) {
  if (reference.state !== 'ok' || candidate.state !== 'ok')
    return { status: 'need', reason: reference.reason ?? candidate.reason, checks: [] }
  if (
    reference.axes.some(
      (x, i) =>
        x.stepM !== candidate.axes[i].stepM ||
        x.axis !== candidate.axes[i].axis ||
        reference.shape[i] !== candidate.shape[i],
    )
  )
    return { status: 'need', reason: 'alignment', checks: [] }
  const checks = [],
    inputs = {},
    residuals = {}
  function check(id, value, max, delta = value) {
    checks.push({ id, from: id, max, unit: 'normalized', required: true })
    inputs[id] = value === null ? { unit: 'normalized', state: 'need' } : { unit: 'normalized', value }
    residuals[id] = delta
  }
  const d = tensor(candidate),
    r = tensor(reference)
  check('tensor', Math.hypot(d[0] - r[0], d[1] - r[1]) / 2, limits.tensorError)
  if (Math.abs(reference.skewness) >= limits.skewEvidence)
    check('polarity', Math.sign(candidate.skewness) === Math.sign(reference.skewness) ? 0 : 1, 0)
  const periodic = reference.axes.some((axis) => axis.lines >= limits.support && axis.pitch)
  for (const [i, x] of reference.axes.entries()) {
    const y = candidate.axes[i]
    check('lines' + i, Math.abs(y.lines - x.lines), limits.lineError, y.lines - x.lines)
    if (x.lines < limits.weakAxis)
      check('extraEdge' + i, Math.max(0, y.peak - x.peak), limits.maxExtraPeak, y.peak - x.peak)
    // For irregular fields use the whole decay curve. For ordered fields compare pitch and phase separately.
    if (!periodic) {
      const e = average(x.r.map((v, k) => Math.abs(y.r[k] - v)))
      check('scale' + i, e, limits.scaleError)
    }
    if (x.pitch && periodic) {
      const delta = y.pitch ? y.pitch.m / x.pitch.m - 1 : null
      check(
        'pitch' + i,
        delta === null ? null : Math.abs(delta),
        Math.max(limits.periodError, 1 / x.pitch.cells),
        delta,
      )
    } else if (!x.pitch && y.pitch && y.lines >= limits.support) check('extraPeriod' + i, 1, 0)
  }
  for (const key of ['rows', 'columns']) {
    if (reference.shift?.[key] > limits.shiftEvidence) {
      const gain = candidate.shift?.[key]
      check(key, gain === undefined ? null : Math.max(0, limits.shiftRequired - gain), 0)
    }
  }
  const result = a.evaluate({ schema: 'spatial-evaluation', version: 1, checks }, inputs)
  return {
    status: result.status,
    checks: result.checks.map((c, i) => ({
      id: c.id,
      status: c.status,
      error: c.observed,
      max: checks[i].max,
      delta: residuals[c.id],
    })),
  }
}
