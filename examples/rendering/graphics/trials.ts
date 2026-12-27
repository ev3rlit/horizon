import { isDeepStrictEqual } from 'node:util'
import { cost, distribution, type CostSummary } from './stats'
import { eyeZ, route, settings, type Api, type Height, type Mode } from './route'
import type { Result } from './series'
import { intervals } from './intervals'

type Run = { id: string; summary: CostSummary }

/** Preserve each run's p95 and sample count. Never pool frames from different visits
 * or report a GPU median from only the subset that passed. */
export function aggregate(runs: Run[], qualified: boolean) {
  if (runs.length !== 5 || new Set(runs.map((v) => v.id)).size !== 5)
    throw Error('Expected five independent runs')
  const metrics = runs.map((r) => r.summary)
  const pass =
    qualified &&
    metrics.every(
      (s) =>
        s.pass &&
        s.gpu &&
        s.halves.length === 2 &&
        s.halves.every((n) => n >= 114 && n <= 120) &&
        s.gpu.n === s.halves[0] + s.halves[1],
    )
  const range = (get: (s: CostSummary) => number) => {
    const values = metrics.map(get)
    const { min, p50, max } = distribution(values)
    return { min, median: p50, max, values }
  }
  const missing: Record<string, number> = {}
  for (const { missing: reasons } of metrics)
    for (const [reason, n] of Object.entries(reasons)) missing[reason] = (missing[reason] ?? 0) + n
  const valid = metrics.reduce((n, s) => n + (s.gpu?.n ?? 0), 0)
  if (valid + Object.values(missing).reduce((n, x) => n + x, 0) !== route.frames * 5)
    throw Error('Unclassified frames')
  return {
    qualified,
    pass,
    valid,
    missing,
    halves: metrics.map((s) => s.halves),
    gpu95: pass ? range((s) => s.gpu!.p95) : null,
    gpu50: pass ? range((s) => s.gpu!.p50) : null,
    prepare95: range((s) => s.prepare.p95),
    submit95: range((s) => s.submit.p95),
    idle50: range((s) => s.idle.p50),
    idle95: range((s) => s.idle.p95),
    request50: range((s) => s.request.p50),
    request95: range((s) => s.request.p95),
    peak: range((s) => s.peakBytes),
    upload95: range((s) => s.upload.p95),
  }
}

type Job = { api: Api; height: Height; mode: Mode; version: string; input: string }

/** An image-only diagnostic still needs the complete tape, the same device and
 * the declared build. It never creates a synthetic set of five cost visits. */
export function reviewCapture(job: Job, capture: Result) {
  const { api, height, mode, version, input } = job
  const { width, inner } = settings(height, mode)
  const ref = capture.data
  if (
    capture.input !== input ||
    capture.api !== api ||
    capture.height !== height ||
    capture.width !== width ||
    ref.api !== api ||
    ref.mode !== mode ||
    ref.version !== version ||
    ref.height !== height ||
    ref.kind !== 'capture' ||
    ref.name !== 'capture' ||
    !isDeepStrictEqual(ref.start.inner, inner) ||
    !isDeepStrictEqual(capture.gpu.viewport, [width, height]) ||
    capture.gpu.dpr !== 1 ||
    capture.gpu.adapter.fallback ||
    (version !== 'baseline' && (!capture.build?.script || capture.build.version !== version)) ||
    !ref.pass ||
    ref.pixels.length !== route.frames ||
    ref.pixels.some(
      (row, i) =>
        row.seq !== route.warm + i || row.depth.mismatches !== 0 || !(row.depth.maxContact <= 0.001),
    ) ||
    ref.mismatch !== 0 ||
    ref.contact !== Math.max(...ref.pixels.map((row) => row.depth.maxContact)) ||
    !ref.rates.pass
  )
    throw Error('Unusable image reference')
  return ref
}

export function review(job: Job, capture: Result, runs: Result[], qualified: boolean) {
  const { api, height, mode, version, input } = job
  const { width, inner } = settings(height, mode)
  const ref = reviewCapture(job, capture)
  const ids = new Set([capture.id])
  const script = runs[0]?.build?.script
  for (const r of [capture, ...runs]) {
    const { data: d, gpu } = r
    if (
      r.input !== input ||
      r.api !== api ||
      r.height !== height ||
      r.width !== width ||
      d.api !== api ||
      d.version !== version ||
      d.mode !== mode ||
      d.height !== height ||
      d.start.hash !== ref.start.hash ||
      !isDeepStrictEqual(d.start.inner, inner) ||
      !isDeepStrictEqual(gpu.viewport, [width, height]) ||
      gpu.dpr !== 1 ||
      r.driver !== capture.driver ||
      r.browser !== capture.browser ||
      !isDeepStrictEqual(gpu.adapter, capture.gpu.adapter) ||
      gpu.adapter.fallback ||
      !isDeepStrictEqual(d.rates, ref.rates) ||
      d.light !== ref.light
    )
      throw Error('Different input, device or history at ' + r.id)
    if (r.build && (r.build.version !== version || r.build.script !== script))
      throw Error('Changed browser code')
  }
  const verified = runs.map((r, i) => {
    const { data: d } = r
    if (!r.build || !script || ids.has(r.id) || d.kind !== 'cost' || d.name !== 'cost' + (i + 1))
      throw Error('Mislabeled trial')
    ids.add(r.id)
    const summary = cost(d.measures)
    if (!isDeepStrictEqual(summary, d.summary) || d.pass !== summary.pass)
      throw Error('Cost record differs from its frames')
    for (const row of d.measures) {
      const t = row.timing!
      if (row.z !== eyeZ(row.seq) || row.weather !== (row.seq >= route.change ? 2 : 1))
        throw Error('Unexpected driving input')
      if (t.gpu === null) continue
      if (t.submissions[0] !== row.seq + 1) throw Error('Wrong submission')
      if (api === 'webgpu' && Math.abs(intervals(t.passes).union - t.gpu) > 1e-6)
        throw Error('Incorrect GPU union')
      if (api === 'webgl2' && t.rawQueryMs !== undefined && t.gpu !== t.rawQueryMs)
        throw Error('Changed elapsed query')
    }
    return { id: r.id, summary }
  })
  return aggregate(verified, qualified)
}
