/** Reconstruct cadence from independent time domains. No browser or device imports. */
export type RunKind = 'motion' | 'still' | 'trace'
export type Draw = Readonly<{
  frame: number
  cpuMs: number | null
  gpuMs: number | null
  gpuFrame: number | null
  uploadBytes: number
  estimatedBytes: number
  revision: number
}>
export type Submission = Draw &
  Readonly<{
    tick: number
    rafMs: number
    issueMs: number
    returnMs: number
    heapBytes: number | null
    width: number
    height: number
    visible: boolean
  }>
/** External presentation feedback only, with a verified submission-to-scanout mapping. */
export type Presented = Readonly<{ frame: number; displayId: number; ms: number }>

function requireMeasurement(ok: boolean, reason: string): asserts ok {
  if (!ok) throw new RangeError('Invalid continuous ledger: ' + reason)
}
const valid = (value: number) => Number.isFinite(value) && value >= 0
const integer = (value: number) => Number.isSafeInteger(value) && value >= 0
const values = (items: (number | null)[]) => items.filter((x): x is number => x !== null)
function stats(input: number[]) {
  if (!input.length) return null
  const ordered = [...input].sort((a, b) => a - b)
  const at = (p: number) => ordered[Math.ceil(p * ordered.length) - 1]
  return { samples: ordered.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}
function cadence(times: number[]) {
  const intervals = times.slice(1).map((x, i) => x - times[i])
  const durationMs = times.at(-1)! - times[0]
  const fps = durationMs > 0 ? (1000 * (times.length - 1)) / durationMs : 0
  const mean = durationMs / intervals.length
  const varianceMs2 = intervals.reduce((s, x) => s + (x - mean) ** 2, 0) / intervals.length
  return {
    durationMs,
    fps,
    intervalMs: stats(intervals)!,
    varianceMs2,
    overTwoPeriods: intervals.filter((x) => x > 2000 / 60).length,
  }
}

export function inspectSubmissions(
  kind: RunKind,
  rows: readonly Submission[],
  presented?: readonly Presented[],
) {
  requireMeasurement(kind === 'still' ? rows.length >= 2 : rows.length === 720, 'sample count')
  const frames = new Set<number>(),
    timers = new Map<number, number>()
  let duplicateTimers = 0,
    changes = 0
  for (const [i, x] of rows.entries()) {
    const p = rows[i - 1]
    requireMeasurement(x.tick === (kind === 'still' ? 719 : i), 'input order')
    requireMeasurement(
      integer(x.frame) && (!p || x.frame === p.frame + 1),
      'missing or repeated submission',
    )
    requireMeasurement(x.revision === x.tick + 1, 'source revision')
    if (p && x.revision !== p.revision) changes++
    requireMeasurement(
      x.width === 1920 && x.height === 1080 && x.visible === true,
      'resolution or visibility',
    )
    requireMeasurement(
      valid(x.rafMs) &&
        valid(x.issueMs) &&
        valid(x.returnMs) &&
        x.returnMs >= x.issueMs &&
        (!p || (x.rafMs > p.rafMs && x.issueMs >= p.returnMs)),
      'clock order',
    )
    requireMeasurement(
      integer(x.uploadBytes) &&
        integer(x.estimatedBytes) &&
        (x.heapBytes === null || integer(x.heapBytes)),
      'memory',
    )
    requireMeasurement(x.cpuMs === null || valid(x.cpuMs), 'cpu timing')
    frames.add(x.frame)
    if (x.gpuFrame !== null || x.gpuMs !== null) {
      requireMeasurement(
        x.gpuFrame !== null &&
          integer(x.gpuFrame) &&
          frames.has(x.gpuFrame) &&
          (x.gpuMs === null || valid(x.gpuMs)),
        'gpu attribution',
      )
      // Device.unmeasuredFrame preserves the origin even if no timer was available.
      if (x.gpuMs === null) continue
      if (timers.has(x.gpuFrame)) {
        requireMeasurement(timers.get(x.gpuFrame) === x.gpuMs, 'conflicting repeated GPU sample')
        duplicateTimers++
      } else timers.set(x.gpuFrame, x.gpuMs)
    }
  }
  const raf = cadence(rows.map((x) => x.rafMs))
  const submit = cadence(rows.map((x) => x.returnMs))
  if (kind === 'still') requireMeasurement(raf.durationMs >= 60000, 'short stationary run')
  function section(start: number, end: number) {
    const chunk = rows.slice(start, end)
    const heaps = values(chunk.map((x) => x.heapBytes))
    return {
      firstTick: chunk[0].tick,
      lastTick: chunk.at(-1)!.tick,
      hostDrawMs: stats(chunk.map((x) => x.returnMs - x.issueMs)),
      cpuMs: stats(values(chunk.map((x) => x.cpuMs))),
      gpuMs: stats(values(chunk.map((x) => timers.get(x.frame) ?? null))),
      uploadBytes: chunk.reduce((sum, x) => sum + x.uploadBytes, 0),
      estimatedBytes: stats(chunk.map((x) => x.estimatedBytes)),
      estimatedChange: chunk.at(-1)!.estimatedBytes - chunk[0].estimatedBytes,
      heapBytes: stats(heaps),
      sampledHeapChange: heaps.length < 2 ? null : heaps.at(-1)! - heaps[0],
    }
  }
  function display() {
    if (!presented) return { status: 'display.unknown' as const, reason: 'no scanout mapping' }
    const ok =
      presented.length === rows.length &&
      presented.every(
        (sample, i) =>
          sample.frame === rows[i].frame &&
          integer(sample.displayId) &&
          valid(sample.ms) &&
          sample.ms >= rows[i].issueMs &&
          (i === 0 ||
            (sample.displayId === presented[i - 1].displayId + 1 && sample.ms > presented[i - 1].ms)),
      )
    if (!ok)
      return {
        status: 'display.failed' as const,
        reason: 'missing, repeated, reordered or invalid display',
      }
    const result = cadence(presented.map((x) => x.ms))
    return {
      ...result,
      status:
        result.fps >= 60 && result.intervalMs.p95 <= 1000 / 60 ? 'display.passed' : 'display.failed',
      requestToDisplayMs: stats(presented.map((x, i) => x.ms - rows[i].issueMs)),
    }
  }
  return {
    kind,
    frames: rows.length,
    distinctSubmissions: frames.size,
    changes,
    raf,
    submit,
    gpuMissing: rows.length - timers.size,
    duplicateTimers,
    display: display(),
    overall: section(0, rows.length),
    segments:
      kind === 'still'
        ? null
        : {
            before: section(0, 420),
            blackout: section(420, 450),
            after: section(450, 720),
          },
  }
}
