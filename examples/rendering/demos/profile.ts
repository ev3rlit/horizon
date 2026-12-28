import type { DisplayCost } from '@everlight/rendering/device'
import type { ViewReport, GeometryStats } from '@everlight/rendering/host'

type Costs = Record<string, number>
/** Captured by an embedded producer at the point where its view accepted the camera. */
type Source = Readonly<{
  time: number
  delta: number
  cut: boolean
  camera: unknown
  input: unknown
  canvas: readonly number[]
  render: readonly number[]
  output: readonly number[]
  submission?: number
}>
type Report = Pick<ViewReport, 'frame' | 'metrics' | 'passes' | 'renderSize' | 'timing'>
export type Observation = {
  now: number
  cpu: number
  wait: number
  report: Report
  cost?: DisplayCost
  geometry?: GeometryStats
  source?: Source
}
export type Sample = {
  frame: number
  ms: number
  cpu: number
  wait: number
  gpu: number | null
  draws: number
  triangles: number
  cameraTriangles?: number
  uncounted: number
  passes: number
  cpuPass: Costs
  gpuPass: Costs
  submission?: number
  cost?: DisplayCost
  geometry?: GeometryStats
  source?: Source
}

const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
export const windowSize = 120

// The next RAF closes a sample. The queue wait after submission belongs to
// the interval which follows that submission, not the one before it.
export function timeline() {
  let samples: Sample[] = []
  let open: Sample | undefined
  let start = 0
  let generation: number | undefined
  let size: Report['renderSize'] = [0, 0]
  function reset() {
    samples = []
    open = undefined
    generation = undefined
    size = [0, 0]
  }
  function record({ now, cpu, wait, report, geometry, cost, source }: Observation) {
    const { timing, frame, metrics, renderSize, passes } = report
    if (!valid(now) || !valid(cpu) || !valid(wait) || frame < 0) return reset()
    if (
      open &&
      (now <= start ||
        frame <= open.frame ||
        renderSize[0] !== size[0] ||
        renderSize[1] !== size[1] ||
        (timing?.deviceGeneration !== undefined &&
          generation !== undefined &&
          generation !== timing.deviceGeneration))
    )
      reset()
    if (open) {
      open.ms = now - start
      samples.push(open)
      if (samples.length > windowSize) samples.shift()
    }
    start = now
    size = renderSize
    open = {
      frame,
      ...(geometry ? { geometry } : {}),
      ...(source && { source }),
      ...(cost && { cost }),
      ms: 0,
      cpu,
      wait,
      gpu: null,
      draws: metrics['render.draw.calls'] ?? 0,
      triangles: metrics['render.geometry.triangles'] ?? 0,
      cameraTriangles: metrics['render.geometry.counters.triangles'],
      uncounted: metrics['render.draw.uncounted'] ?? 0,
      passes: 0,
      cpuPass: Object.create(null),
      gpuPass: Object.create(null),
    }
    for (const p of passes)
      if (p.state === 'ran' || p.state === 'part') {
        open.passes++
        if (valid(p.cpu)) open.cpuPass[p.pass] = p.cpu
      }
    if (timing?.deviceGeneration !== undefined) generation = timing.deviceGeneration
    if (cost) return
    if (!timing || !valid(timing.gpu) || timing.frame > frame) return
    // inspect() returns the latest resolved GPU measurement, often several
    // submissions old. Only attach it to its own view-local frame, once.
    const target = timing.frame === frame ? open : samples.findLast((s) => s.frame === timing.frame)
    if (!target || target.gpu !== null) return
    target.gpu = timing.gpu
    target.submission = timing.submission
    // The host has merged overlapping intervals of each named pass. The
    // state field describes today's submission and is irrelevant here.
    for (const p of passes) if (valid(p.gpu)) target.gpuPass[p.pass] = p.gpu
  }
  function read(prefer?: 'CPU' | 'GPU') {
    for (const s of samples)
      if (s.cost) {
        s.gpu = s.cost.gpu
        s.gpuPass = s.cost.passes
        s.submission = s.cost.submissions.at(-1)?.submission
      }
    const summary = summarize(samples, prefer)
    return { size, samples, summary }
  }
  return { reset, record, read }
}
export function summarize(samples: readonly Sample[], prefer: 'CPU' | 'GPU' = 'GPU') {
  if (!samples.length) return null
  const count = samples.length
  const times = samples.map((s) => s.ms).sort((a, b) => a - b)
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
  const measured = samples.flatMap((s) => (s.gpu === null ? [] : [s.gpu]))
  const details = prefer === 'GPU' ? samples.filter((s) => Object.keys(s.gpuPass).length > 0) : []
  const totals = new Map<string, number>()
  const source = details.length ? details : samples
  for (const row of source) {
    for (const [name, cost] of Object.entries(details.length ? row.gpuPass : row.cpuPass))
      totals.set(name, (totals.get(name) ?? 0) + cost)
  }
  const top = [...totals]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, sum]) => ({ name, ms: sum / source.length }))
  const ms = mean(times)
  return {
    fps: 1000 / ms,
    ms,
    p95: times[Math.ceil(0.95 * count) - 1],
    cpu: mean(samples.map((s) => s.cpu)),
    wait: mean(samples.map((s) => s.wait)),
    gpu: measured.length ? mean(measured) : null,
    gpuSamples: measured.length,
    passSource: details.length ? 'GPU' : 'CPU',
    passSamples: source.length,
    top,
  }
}
