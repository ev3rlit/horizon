import { EngineFault } from '../../engine'
import {
  average,
  channel,
  commonGrid,
  luminance,
  qDistance,
  quantile,
  type MaterialSampleSet,
} from './research-samples'
import {
  appearance,
  correlationDistance,
  energy,
  histogram,
  pearson,
  structure,
  tangent,
  tv,
} from './research-metrics'

const weights = [25, 15, 10, 15, 15, 10, 10]
const labels = ['appearance', 'frequency', 'color', 'structure', 'relief', 'roughness', 'lighting']

/** EMSS v1 scores in order: appearance, frequency, color, structure, relief, roughness and lighting. */
export type MaterialGrade = Readonly<{
  status: 'pass' | 'fail' | 'incomplete' | 'invalid'
  emss: number | null
  scores: readonly (number | null)[]
  reasons: readonly string[]
}>

/** Grade a complete vector without rounding or redistributing missing weights. */
export function gradeMaterial(scores: readonly (number | null)[]): MaterialGrade {
  if (scores.length > 7 || scores.some((x) => x !== null && (!Number.isFinite(x) || x < 0 || x > 100)))
    return { status: 'invalid', scores: [], emss: null, reasons: ['score.range'] }
  const vector = labels.map((_, i) => scores[i] ?? null)
  const reasons = labels.filter((_, i) => vector[i] === null).map((x) => x + '.missing')
  if (reasons.length) return { status: 'incomplete', emss: null, scores: vector, reasons }
  const emss = weights.reduce((sum, w, i) => sum + w * vector[i]!, 0) / 100
  for (let i = 0; i < labels.length; i++) if (vector[i]! < 80) reasons.push(labels[i] + '.below80')
  if (emss < 90) reasons.push('emss.below90')
  return { status: reasons.length ? 'fail' : 'pass', emss, scores: vector, reasons }
}

/** Independent controls, measured outside the generator. Opposed lights are in +axis, −axis order. */
export type MaterialControls = Readonly<{
  referenceReads?: readonly string[]
  slopes?: readonly Readonly<{
    axis: 'u' | 'v'
    expected: 1 | -1
    normal: readonly [number, number, number]
    lights: readonly [number, number]
  }>[]
  /** Allowed absolute height interval for a known specimen, in metres. */
  heightRangeM?: readonly [number, number]
  colorWithoutAO?: ArrayLike<number>
  beforeCalibration?: MaterialSampleSet
  /** Opposite samples or full bake vs. adjacent tiles, including derivatives. */
  neighbours?: readonly Readonly<{ a: ArrayLike<number>; b: ArrayLike<number>; tolerance: number }>[]
}>

function different(a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined, tolerance = 0) {
  if (!a || !b) return a !== b
  if (a.length !== b.length || !a.length || !Number.isFinite(tolerance) || tolerance < 0) return true
  for (let i = 0; i < a.length; i++)
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i]) || Math.abs(a[i] - b[i]) > tolerance)
      return true
  return false
}

function controls(candidate: MaterialSampleSet, c: MaterialControls) {
  const issues: string[] = []
  if (c.referenceReads?.length) issues.push('source.leak')
  if (
    c.slopes?.some(
      (s) =>
        !(s.normal[s.axis === 'u' ? 0 : 1] * s.expected > 0) ||
        !((s.lights[0] - s.lights[1]) * s.expected > 0),
    )
  )
    issues.push('normal.axis')
  if (c.heightRangeM && candidate.heightM) {
    const [min, max] = c.heightRangeM
    for (let i = 0; i < candidate.heightM.length; i++)
      if (!(candidate.heightM[i] >= min && candidate.heightM[i] <= max)) {
        issues.push('height.unit')
        break
      }
  }
  if (c.colorWithoutAO && different(candidate.color, c.colorWithoutAO)) issues.push('ao.contamination')
  const before = c.beforeCalibration
  if (
    before &&
    (different(before.heightM, candidate.heightM) ||
      different(before.normal, candidate.normal) ||
      different(before.extentM, candidate.extentM) ||
      before.width !== candidate.width ||
      before.height !== candidate.height)
  )
    issues.push('calibration.geometry')
  if (c.neighbours?.some((pair) => different(pair.a, pair.b, pair.tolerance)))
    issues.push('boundary.mismatch')
  return issues
}

const score = (...ratios: number[]) => Math.max(0, 100 - 20 * average(ratios))

/** Raw distances are included even for incomplete comparisons. Missing channels are never inferred. */
export type MaterialComparison = MaterialGrade &
  Readonly<{
    diagnostics: Readonly<
      Partial<
        Record<
          | 'colorQ'
          | 'colorTV'
          | 'roughnessQ'
          | 'metallicQ'
          | 'normalQ'
          | 'angleQ'
          | 'heightQ'
          | 'heightSpanM'
          | 'heightCorrelation'
          | 'lumaEnergyTV'
          | 'normalEnergyTV'
          | 'area'
          | 'diameter'
          | 'orientation'
          | 'autocorrelation'
          | 'referenceComponents'
          | 'candidateComponents'
          | 'patchQ'
          | 'contrastQ'
          | 'gradientQ'
          | 'lightQ'
          | 'bright'
          | 'width'
          | 'height'
          | 'pitchXM'
          | 'pitchYM',
          number
        >
      >
    >
  }>

/** Measure one observation on the common spatial band. This does not certify matrix coverage. */
export function compareMaterial(
  reference: MaterialSampleSet,
  candidate: MaterialSampleSet,
  checks: MaterialControls = {},
): MaterialComparison {
  const diagnostics: Record<string, number> = {}
  const invalid = controls(candidate, checks)
  function reject(reasons: string[]): MaterialComparison {
    return { status: 'invalid', emss: null, scores: [], reasons, diagnostics }
  }
  if (invalid.length) return reject(invalid)
  try {
    const [a, b] = commonGrid(reference, candidate)
    const { width, height } = a
    const d = diagnostics
    Object.assign(d, { width, height, pitchXM: a.extentM[0] / width, pitchYM: a.extentM[1] / height })
    const missing: string[] = []
    const scores: (number | null)[] = Array(7).fill(null)
    d.colorQ = average([0, 1, 2].map((k) => qDistance(channel(a.color, k), channel(b.color, k))))
    d.colorTV = tv(histogram(a.color), histogram(b.color))
    scores[2] = score(d.colorQ / 0.06, d.colorTV / 0.25)
    d.roughnessQ = qDistance(a.roughness, b.roughness)
    if (a.metallic && b.metallic) d.metallicQ = qDistance(a.metallic, b.metallic)
    else missing.push('metallic.missing')
    const band = Math.min(width, height) > 8
    if (band) d.lumaEnergyTV = tv(energy(a, luminance(a.color)), energy(b, luminance(b.color)))
    else missing.push('octave.missing')
    if (a.normal && b.normal) {
      const x = a.normal,
        y = b.normal
      d.normalQ = average([0, 1].map((k) => qDistance(channel(x, k), channel(y, k))))
      d.angleQ = qDistance(tangent(x, true), tangent(y, true))
      if (band) {
        d.normalEnergyTV = tv(energy(a, tangent(x)), energy(b, tangent(y)))
        scores[1] = score(d.lumaEnergyTV / 0.2, d.normalEnergyTV / 0.2)
      }
    } else missing.push('normal.missing')
    if (a.heightM && b.heightM) {
      const h = Float64Array.from(a.heightM).sort()
      d.heightQ = qDistance(h, b.heightM)
      d.heightSpanM = quantile(h, 0.95) - quantile(h, 0.05)
      d.heightCorrelation = correlationDistance(
        pearson(a.roughness, a.heightM, width),
        pearson(b.roughness, b.heightM, width),
      )
      if (a.resolutionM) {
        if (Math.min(width, height) > 1) {
          Object.assign(d, structure(a, a.heightM, b.heightM, quantile(h, 0.2)))
          scores[3] = score(
            d.area / 0.1,
            d.diameter / 0.05,
            d.orientation / 0.2,
            d.autocorrelation / 0.15,
          )
        }
        if (a.normal && b.normal)
          scores[4] = score(
            d.heightQ / Math.max(d.heightSpanM, a.resolutionM) / 0.15,
            d.normalQ / 0.08,
            d.angleQ / 0.1,
          )
        if (a.metallic && b.metallic)
          scores[5] = score(d.roughnessQ / 0.08, d.metallicQ / 0.05, d.heightCorrelation / 0.2)
      } else missing.push('height.datum')
    } else missing.push('height.missing')
    const x = a.captures,
      y = b.captures
    if (x && y) {
      if (
        x.width !== y.width ||
        x.height !== y.height ||
        x.light !== y.light ||
        different(x.mask, y.mask)
      )
        return reject(['capture.mismatch'])
      const render = appearance(x, y)
      if (render) {
        Object.assign(d, render)
        scores[0] = score(d.patchQ / 0.08, d.contrastQ / 0.05, d.gradientQ / 0.04)
        scores[6] = score(d.lightQ / 0.1, d.bright / 0.05)
      } else missing.push('patch.missing')
    } else missing.push('capture.missing')
    const grade = gradeMaterial(scores)
    return { ...grade, reasons: [...missing, ...grade.reasons], diagnostics }
  } catch (error) {
    if (!(error instanceof EngineFault)) throw error
    const code = error.data.code
    if (code === 'render.materialChannel' || code === 'render.materialUnit')
      return { status: 'incomplete', emss: null, scores: [], reasons: [code], diagnostics }
    return reject([code])
  }
}
