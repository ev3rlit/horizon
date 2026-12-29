// Development diagnostics. The generating seed, filenames and colors are not distance signals.
// Compare only common measurements with the same physical basis. Cross-object tolerances
// are symmetric. A subject's own gate uses its reference as the denominator.
import { fixed } from './structure.mjs'
const abs = Math.abs
const finite = (...values) => values.every(Number.isFinite)
const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length
const axis = (a, b) => Math.min(abs(a - b), Math.PI - abs(a - b))
const period = (a, b) => Math.min(abs(a - b), 1 - abs(a - b))
function tv(a, b) {
  return 0.5 * a.reduce((s, x, i) => s + abs(x - b[i]), 0)
}
export function errors(a, b, { pitchM, resolutionM, areaM2 }, symmetric = false) {
  const out = {}
  function delta(name, x, y, span, fn = (a, b) => abs(a - b)) {
    if (finite(x, y, span) && span > 0) out[name] = fixed(fn(x, y) / span)
  }
  function ratio(name, x, y, width, step) {
    delta(name, x, y, Math.max(symmetric ? (abs(x) + abs(y)) / 2 : abs(x), step) * width)
  }
  for (let i = 0; i < 3; i++) ratio('size' + i, a.sizeM?.[i], b.sizeM?.[i], 0.15, pitchM)
  for (let i = 0; i < 2; i++) ratio('pitch' + i, a.pitchM[i], b.pitchM[i], 0.1, pitchM)
  delta('stagger', a.rowShift, b.rowShift, 0.05, period)
  if (a.bins && b.bins) out.direction = fixed(tv(a.bins, b.bins) / 0.15)
  delta('axis', a.axis, b.axis, Math.PI / 18, axis)
  if (resolutionM) ratio('step', a.span, b.span, 0.15, resolutionM)
  delta('area', a.area, b.area, 0.05)
  delta('coating', a.finishDelta, b.finishDelta, 0.08)
  ratio('forks', a.branchesM2, b.branchesM2, 0.2, 1 / areaM2)
  delta('largest', a.largest, b.largest, 0.1)
  return out
}
export function feature(metric, r, g, calibration, lobes, coverage) {
  const d = errors(r, g, calibration)
  let keys = [],
    partial
  switch (metric) {
    case 'size':
      keys = ['size0', 'size1', 'size2']
      break
    case 'pitch':
      keys = ['pitch0', 'pitch1', 'stagger']
      break
    case 'axis':
      keys = r.axis === null ? ['direction'] : ['direction', 'axis']
      break
    case 'step':
      keys = ['step']
      partial = 'step.sign'
      break
    case 'area':
      keys = ['area', 'coating']
      break
    case 'network':
      keys = ['forks', 'largest']
      break
    case 'lobe': {
      keys = ['peak', 'fwhm']
      const [a, b] = lobes ?? []
      if (a && b) {
        d.peak = fixed(abs(a.peakDeg - b.peakDeg) / 5)
        if (finite(a.widthDeg, b.widthDeg))
          d.fwhm = fixed(abs(a.widthDeg - b.widthDeg) / (0.15 * Math.max(2, a.widthDeg)))
      }
      partial = 'synthetic.strip'
      break
    }
    case 'opening':
      keys = ['front']
      if (coverage && finite(...coverage)) d.front = fixed(abs(coverage[0] - coverage[1]) / 0.03)
      partial = 'oblique.depth.shadow'
      break
    default:
      throw Error('unknown observation ' + metric)
  }
  const gaps = keys.filter((k) => !Number.isFinite(d[k]))
  const ratios = Object.fromEntries(keys.map((k) => [k, d[k] ?? null]))
  const values = Object.values(ratios).filter(Number.isFinite)
  return {
    ratios,
    max: values.length ? Math.max(...values) : null,
    result: values.some((x) => x > 1) ? 'outside' : gaps.length || partial ? 'incomplete' : 'inside',
    gaps: [...gaps, ...(partial ? [partial] : [])],
  }
}
// A distinct observation family counts once regardless of its number of quantiles.
const group = {
  size: ['size0', 'size1', 'size2'],
  pitch: ['pitch0', 'pitch1', 'stagger'],
  axis: ['direction', 'axis'],
  step: ['step'],
  area: ['area', 'coating'],
  network: ['forks', 'largest'],
}
const joint = (a, b, key) => Object.hasOwn(a, key) && Object.hasOwn(b, key)
function common(a, b) {
  const result = {}
  for (const [key, signals] of Object.entries(group)) {
    const shared = signals.filter((k) => joint(a, b, k))
    if (shared.length) result[key] = avg(shared.map((k) => a[k]))
  }
  return result
}
export function neighbors(a, b) {
  if (a.basis !== b.basis) return null
  const cal = {
    pitchM: Math.max(a.cal.pitchM, b.cal.pitchM),
    areaM2: Math.min(a.cal.areaM2, b.cal.areaM2),
    resolutionM: Math.max(a.cal.resolutionM ?? 0, b.cal.resolutionM ?? 0),
  }
  const known = errors(a.shape, b.shape, cal, true),
    items = common(known, known)
  if (Object.keys(items).length < 2) return null
  return fixed(avg(Object.values(items)))
}
export function identity(a, b) {
  const distance = neighbors(a, b)
  if (distance === null) return null
  const cal = {
    pitchM: Math.max(a.cal.pitchM, b.cal.pitchM),
    areaM2: Math.min(a.cal.areaM2, b.cal.areaM2),
    resolutionM: Math.max(a.cal.resolutionM ?? 0, b.cal.resolutionM ?? 0),
  }
  const refs = errors(a.shape, b.shape, cal, true)
  const selected = Object.keys(refs).sort((u, v) => refs[v] - refs[u] || u.localeCompare(v))[0]
  function score(g, h) {
    const here = errors(g.shape, g.morph, cal, true),
      other = errors(h.shape, g.morph, cal, true)
    const within = Object.keys(refs).filter((k) => joint(here, other, k))
    const pick = (row) => Object.fromEntries(within.map((k) => [k, row[k]]))
    const d1 = common(pick(here), refs),
      d2 = common(pick(other), refs)
    if (Object.keys(d1).length < 2) return { margin: null, primary: null }
    return {
      margin: fixed(avg(Object.values(d2)) - avg(Object.values(d1))),
      primary: joint(here, other, selected) ? fixed(other[selected] - here[selected]) : null,
    }
  }
  const left = score(a, b),
    right = score(b, a)
  return { distance, selected, delta: refs[selected], left, right }
}
