/** Native lighting acceptance measurements. Input times are monotonic milliseconds. @module */
import { verifyGrid } from '../tracing/native'

const stages = ['visibility', 'depth', 'surface', 'lighting', 'composite', 'present'] as const
type Size = readonly [number, number]
export type FrameRecord = Readonly<{
  segment: string
  id: number
  time: number
  sourceKey: string
  viewKey: string
  input: number
  ready: number
  submit: number
  done: number | null
  pending: number
  grids: Readonly<Record<(typeof stages)[number], Size>>
  synthetic?: boolean
  shown?: number | null
  presentedId?: number
  repeated?: boolean
}>
export type Recording = Readonly<{
  unit: 'ms'
  size: Size
  frames: number
  start: number
  rows: readonly FrameRecord[]
}>
const valid = (v: unknown, reason: string): void => {
  if (!v) throw new RangeError(reason)
}
const finite = (v: number) => Number.isFinite(v) && v >= 0
const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.ceil(v.length * q) - 1]
const budget = 1000 / 60
// Numerical cancellation of two performance.now values must not change an exact boundary.
const within = (ms: number, max: number) => ms <= max + 1e-9

type PolicySample = Readonly<{
  policy?: string
  pipeline?: string
  preparing?: boolean
  pendingSelection?: boolean
  support?: number
  admitted?: number
  unsupported?: string
  plan?: string
  epoch?: number
  submitted?: number
  virtual?: { selection?: string | null }
  proof?: {
    provider?: string | null
    receiverPass?: string | null
    resolvePass?: string | null
    passSubmit?: number
    program?: string
    page?: string
    sequence?: number
    version?: { scope: string }
  }
  steps?: readonly string[]
}>

/** Check the actual survey program and submitted passes. Empty lighting support is
 * valid here. Positive pixel contribution is assessed separately on linear captures. */
export function validateVirtual(sample: PolicySample) {
  const { plan, proof, virtual, submitted, epoch, steps } = sample
  valid(sample.policy === 'virtual' && sample.pipeline === 'virtual', 'policy.pipeline')
  valid(typeof plan === 'string' && plan.length > 0, 'policy.plan')
  valid(
    Number.isSafeInteger(epoch) && epoch! >= 0 && Number.isSafeInteger(submitted) && submitted! >= 0,
    'policy.receipt',
  )
  valid(typeof virtual?.selection === 'string' && virtual.selection.length > 0, 'policy.selection')
  valid(
    proof?.provider === 'lighting.surfaceDiffuse' &&
      proof.receiverPass === 'lighting.observeSurface' &&
      proof.resolvePass === 'lighting.ambient' &&
      proof.passSubmit === submitted &&
      (!steps || (steps.includes(proof.receiverPass) && steps.includes(proof.resolvePass))),
    'policy.attestation',
  )
  valid(
    typeof proof?.page === 'string' &&
      proof.page.length > 0 &&
      typeof proof.program === 'string' &&
      proof.program.length > 0 &&
      typeof proof.version?.scope === 'string' &&
      proof.version.scope.length > 0 &&
      Number.isSafeInteger(proof.sequence) &&
      proof.sequence! >= 0 &&
      virtual?.selection === proof.page + '.' + proof.sequence,
    'policy.selection.foreign',
  )
}

/** Keep startup rows in the measured interval. A fallback cannot count as B or V. */
export function validatePolicy(
  rows: readonly { stats?: PolicySample; segment?: string }[],
  requested: 'direct' | 'hybrid' | 'virtual',
) {
  valid(rows.length > 0 && rows[0].stats?.policy === 'direct', 'policy.cold')
  let firstReady = -1
  let previous = -1
  let linked = false
  for (const [index, row] of rows.entries()) {
    const { policy, preparing, unsupported, pipeline, submitted, epoch } = row.stats ?? {}
    valid(!unsupported, 'policy.unsupported ' + (unsupported ?? ''))
    if (pipeline !== undefined) valid(pipeline === policy, 'policy.pipeline')
    if (requested === 'virtual') {
      valid(pipeline === policy, 'policy.pipeline')
      valid(
        Number.isSafeInteger(epoch) &&
          epoch! >= 0 &&
          epoch === rows[0].stats?.epoch &&
          Number.isSafeInteger(submitted) &&
          submitted! > previous,
        'policy.receipt',
      )
      previous = submitted!
    }
    if (requested !== 'direct' && policy === 'direct') {
      valid(!row.segment || row.segment === 'cold', 'policy.fallback')
      valid(!linked && (index === 0 || preparing === true), 'policy.fallback')
      continue
    }
    valid(policy === requested && !preparing, 'policy.mismatch')
    linked = true
    // The optional program can run before the first shared page has been
    // authorized. Keep these submissions visible, but never count them as V.
    if (requested === 'virtual' && row.stats?.pendingSelection === true) {
      valid(
        firstReady === -1 &&
          row.segment === 'cold' &&
          row.stats.virtual?.selection === null &&
          row.stats.support === 0 &&
          row.stats.admitted === 0 &&
          row.stats.proof?.passSubmit == null,
        'policy.selection',
      )
      continue
    }
    if (requested === 'virtual') validateVirtual(row.stats!)
    if (firstReady === -1) firstReady = index
  }
  valid(firstReady >= 0, 'policy.incomplete')
  return { firstReady, readyFrames: rows.length - firstReady }
}

function cadence(times: number[]) {
  const intervals = times.slice(1).map((end, i) => end - times[i])
  valid(intervals.every(finite), 'clock.order')
  const span = times[times.length - 1] - times[0]
  const fps = span === 0 ? null : (1000 * intervals.length) / span
  const p95 = intervals.length ? quantile(intervals, 0.95) : null
  return {
    fps,
    p95,
    ties: intervals.filter((t) => t === 0).length,
    rate: fps !== null && within(span, intervals.length * budget),
  }
}

/** A partial run is always smoke only. Arrival ties are measured, duplicate submissions are rejected. */
export function measure(record: Recording, segments: readonly string[], expectedHz = 60) {
  const { frames, rows, size } = record
  valid(expectedHz === 60 && record.unit === 'ms' && finite(record.start), 'clock.unit')
  valid(
    Number.isInteger(frames) &&
      frames >= 1 &&
      frames <= 720 &&
      segments.length === 4 &&
      new Set(segments).size === 4 &&
      rows.length === segments.length * frames,
    'frame.count',
  )
  let previous = record.start
  let lastDone = record.start
  let lastShown = -Infinity
  const summary = segments.map((segment, part) => {
    const section = rows.slice(part * frames, (part + 1) * frames)
    const times: number[] = [],
      display: number[] = [],
      latency: number[] = []
    const seen = new Set<string>()
    for (const [i, r] of section.entries()) {
      valid(r.segment === segment && r.id === i && r.time === i / expectedHz, 'frame.index')
      valid(Boolean(r.sourceKey) && Boolean(r.viewKey) && !seen.has(r.viewKey), 'frame.key')
      seen.add(r.viewKey)
      valid(
        !r.synthetic && Number.isInteger(r.pending) && r.pending > 0 && r.pending <= 2,
        'frame.queue',
      )
      for (const name of stages) {
        const grid = r.grids[name]
        valid(grid?.length === 2, 'grid.' + name)
        verifyGrid(size, grid[0], grid[1], name)
      }
      if (r.done === null) throw new RangeError('frame.incomplete')
      valid(
        [r.input, r.ready, r.submit, r.done].every(finite) &&
          previous <= r.input &&
          r.ready <= r.submit &&
          r.input <= r.submit &&
          r.submit <= r.done &&
          r.done >= lastDone,
        'clock.order',
      )
      previous = r.submit
      lastDone = r.done
      times.push(r.done)
      latency.push(r.done - r.submit)
      valid(!r.repeated, 'display.repeat')
      if (r.shown != null) {
        valid(
          finite(r.shown) && r.shown >= r.submit && r.presentedId === i && r.shown > lastShown,
          'display.identity',
        )
        display.push(r.shown)
        lastShown = r.shown
      }
    }
    const completed = cadence(times)
    const presented = display.length === frames ? cadence(display) : null
    const pass =
      frames === 720 && completed.rate && completed.p95 !== null && within(completed.p95, budget)
    return {
      segment,
      completed,
      presented,
      submitToDoneMs: { p95: quantile(latency, 0.95), p99: quantile(latency, 0.99) },
      throughput: frames < 720 ? 'smoke' : pass ? 'pass' : 'fail',
      display: frames < 720 ? 'smoke' : !presented ? 'unknown' : presented.rate ? 'pass' : 'fail',
    }
  })
  const first = rows[0]
  valid(first.ready >= record.start, 'startup.order')
  return {
    segments: summary,
    first: {
      readyMs: first.ready - record.start,
      doneMs: first.done! - record.start,
      shownMs: first.shown == null ? null : first.shown - record.start,
      afterReadyMs: first.shown == null ? null : first.shown - first.ready,
    },
  }
}

/** Only a verified controllable display event is comparable against a matched cold baseline. */
export function firstDisplay(a: number | null, b: number | null, validColdStart: boolean) {
  if (!validColdStart) return 'fail'
  if (a === null || b === null) return 'unknown'
  valid(finite(a) && finite(b), 'startup.clock')
  return within(b - a, budget) ? 'pass' : 'fail'
}

/** Input to changed display latency, for one homogeneous edit kind and API. */
export function editLatency(ms: readonly number[], pipelines: number) {
  valid(ms.every(finite) && Number.isSafeInteger(pipelines) && pipelines >= 0, 'edit.input')
  if (ms.length < 20) return { status: 'unknown', p95: null }
  const p95 = quantile([...ms], 0.95)
  return { p95, status: pipelines === 0 && within(p95, 2 * budget) ? 'pass' : 'fail' }
}

/** Validate ordered, contiguous, half-open sample intervals for a single undenoised tile. */
export function verifySamples(
  runs: readonly { seed: number; raw: boolean; ranges: readonly Size[] }[],
  seeds: readonly number[],
) {
  valid(
    seeds.length === 2 &&
      seeds.every(Number.isSafeInteger) &&
      seeds[0] !== seeds[1] &&
      runs.length === seeds.length,
    'reference.seeds',
  )
  for (const [i, r] of runs.entries()) {
    valid(r.seed === seeds[i] && r.raw === true, 'reference.source')
    let next = 0
    for (const [start, end] of r.ranges) {
      valid(start === next && Number.isInteger(end) && end > start, 'reference.range')
      next = end
    }
    valid(next === 256, 'reference.count')
  }
}

type Coverage = {
  mask: ArrayLike<number>
  support: ArrayLike<number>
  confidence: ArrayLike<number>
  current: ArrayLike<number>
  published: ArrayLike<number>
  count: ArrayLike<number>
}
/** The mask is computed from the independent first hit, before inspecting B. */
export function convergence(input: Coverage, elapsedMs: number) {
  const { mask, support, confidence, current, published, count } = input
  valid(
    finite(elapsedMs) &&
      [support, confidence, current, published, count].every((a) => a.length === mask.length),
    'coverage.size',
  )
  let visible = 0,
    covered = 0
  for (let i = 0; i < mask.length; i++) {
    const c = confidence[i]
    valid((mask[i] === 0 || mask[i] === 1) && finite(c) && c <= 1, 'coverage.input')
    if (c > 0)
      valid(
        mask[i] === 1 &&
          Number.isInteger(count[i]) &&
          count[i] > 0 &&
          current[i] === 1 &&
          published[i] === 1 &&
          support[i] >= c &&
          support[i] <= 1,
        'coverage.false',
      )
    visible += mask[i]
    if (c >= 0.8) covered++
  }
  valid(visible > 0, 'coverage.empty')
  return { visible, covered, pass: elapsedMs <= 2000 && covered >= 0.9 * visible }
}

/** Check cosine response, degree-two SH axes and the difference across a thin wall. */
export function physical(input: {
  sky: number
  irradiance: readonly [number, number, number]
  axes: readonly [number, number, number]
  closed: number
  open: number
  noise: number
}) {
  const { sky, irradiance, axes, closed, open, noise } = input
  valid(
    sky > 0 &&
      irradiance.length === 3 &&
      axes.length === 3 &&
      [sky, ...irradiance, ...axes, closed, open, noise].every(finite),
    'physical.input',
  )
  const uniform = irradiance.every((e) => within(Math.abs(e / (Math.PI * sky) - 1), 0.02))
  const directional = axes.every((x, i) => within(Math.abs(x - [1.0625, 0.09375, 0.0625][i]), 0.02))
  return {
    uniform,
    directional,
    wall: open <= noise ? 'unknown' : closed <= 0.05 * open ? 'pass' : 'fail',
  }
}

export type Film = {
  emission: ArrayLike<number>
  direct: ArrayLike<number>
  indirect: ArrayLike<number>
  total: ArrayLike<number>
}
function luminance(data: ArrayLike<number>, i: number) {
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
}
function checkEnergy(film: Film, start: number) {
  for (let i = start; i < start + 3; i++) {
    const e = film.emission[i],
      d = film.direct[i],
      b = film.indirect[i],
      t = film.total[i]
    valid(
      finite(e) &&
        finite(d) &&
        finite(b) &&
        finite(t) &&
        Math.abs(e + d + b - t) <= Math.max(0.0001, 0.001 * t),
      'film.energy',
    )
  }
}
export type ErrorBand = Readonly<{ base: number; next: number; noise: number; signal: number }>
/** Compare exposure-independent RGB layers over a fixed region of the active grid. */
export function compare(
  size: Size,
  region: readonly [number, number, number, number],
  films: readonly [Film, Film, Film, Film],
) {
  const [w, h] = size,
    [x, y, width, height] = region
  valid(
    [...size, ...region].every(Number.isSafeInteger) &&
      x >= 0 &&
      y >= 0 &&
      width > 0 &&
      height > 0 &&
      x + width <= w &&
      y + height <= h,
    'film.region',
  )
  for (const film of films)
    valid(
      [film.total, film.emission, film.direct, film.indirect].every((a) => a.length === 3 * w * h),
      'film.grid',
    )
  const [a, b, x1, x2] = films
  const sums = () => ({ base: 0, next: 0, noise: 0, signal: 0 })
  const result = { total: sums(), indirect: sums() }
  for (let row = y; row < y + height; row++)
    for (let col = x; col < x + width; col++) {
      const start = (w * row + col) * 3
      for (const film of films) checkEnergy(film, start)
      for (const k of ['total', 'indirect'] as const) {
        const first = luminance(x1[k], start),
          second = luminance(x2[k], start),
          ref = (first + second) / 2
        result[k].base += Math.abs(luminance(a[k], start) - ref)
        result[k].next += Math.abs(luminance(b[k], start) - ref)
        result[k].noise += Math.abs(first - second)
        result[k].signal += Math.abs(ref)
      }
    }
  for (const v of Object.values(result)) {
    const den = Math.max(v.signal, 0.01 * width * height)
    v.base /= den
    v.next /= den
    v.noise /= den
  }
  return result
}
function median(values: number[]) {
  values.sort((a, b) => a - b)
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
}
/** All regions must be protected even if another shows a large improvement. */
export function quality(score: readonly ErrorBand[], guard: readonly ErrorBand[]) {
  if (!score.length || !guard.length) return 'unknown'
  for (const v of [...score, ...guard]) {
    valid([v.base, v.next, v.noise, v.signal].every(finite), 'quality.input')
    if (v.next > Math.max(v.base, v.noise) + 1e-12) return 'regression'
  }
  if (score.every((v) => v.base <= v.noise || v.signal === 0)) return 'unknown'
  return median(score.map((v) => v.next)) <= 0.8 * median(score.map((v) => v.base)) + 1e-12
    ? 'pass'
    : 'fail'
}
