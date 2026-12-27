import type { FrameTiming, PassTiming } from '../types'

/** Length of the time covered by at least one interval. Passes overlap on tiled GPUs, so
 * adding their durations would count the same moment twice. */
export function unionLength(intervals: readonly Readonly<{ begin: number; end: number }>[]): number {
  const sorted = [...intervals].sort((a, b) => a.begin - b.begin)
  let total = 0
  let until = -Infinity
  for (const { begin, end } of sorted) {
    total += Math.max(0, end - Math.max(begin, until))
    until = Math.max(until, end)
  }
  return total
}

/** Builds the report of a frame from raw GPU clock readings in nanoseconds. Returns null
 * when the readings cannot be true: missing, running backwards, or longer than the wall
 * time in milliseconds between encoding and completion. */
export function measuredFrame(
  frame: number,
  labels: readonly string[],
  /** Begin and end of each measured pass. Labels past its length were not measured. */
  stamps: BigUint64Array | readonly bigint[],
  wall: number,
  /** Resolution of the GPU clock and tolerance of the comparison, ms. */
  slack = 0.35,
  /** Passes that drew nothing. A GPU may leave out their readings, so they get no time. */
  empty: ReadonlySet<number> = new Set(),
): FrameTiming | null {
  if (stamps.length % 2 || stamps.length > labels.length * 2 || !Number.isFinite(wall) || wall < 0)
    return null
  const measured = stamps.length / 2
  if (!measured) return unmeasuredFrame(frame, labels)
  let first: bigint | undefined
  for (let i = 0; i < measured; i++) {
    if (empty.has(i)) continue
    const begin = stamps[i * 2]
    if (!begin || stamps[i * 2 + 1] < begin) return null
    if (first === undefined || begin < first) first = begin
  }
  if (first === undefined) return unmeasuredFrame(frame, labels)
  const start = first
  const passes = labels.map((label, i): PassTiming => {
    if (i >= measured || empty.has(i)) return { label, milliseconds: null, begin: 0, end: 0 }
    const begin = Number(stamps[i * 2] - start) / 1e6
    const end = Number(stamps[i * 2 + 1] - start) / 1e6
    return { label, milliseconds: end - begin, begin, end }
  })
  const gpu = unionLength(passes.slice(0, measured))
  if (gpu > wall + slack) return null
  // A sum over some of the passes would look like a fast frame.
  const partial = labels.some((_, i) => i >= measured && !empty.has(i))
  return { frame, gpu: partial ? null : gpu, passes }
}

/** The report of a frame on a device that has no GPU timer. */
export function unmeasuredFrame(frame: number, labels: readonly string[]): FrameTiming {
  return {
    frame,
    gpu: null,
    passes: labels.map((label) => ({ label, milliseconds: null, begin: 0, end: 0 })),
  }
}
