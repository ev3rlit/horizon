import type { FrameTiming, TimingObservation } from '../types'
import { observeTiming } from '../observe'
import { measuredFrame, unmeasuredFrame } from '../shared/timing'
import type { GL, TimerQuery } from './context'

type Sample = Readonly<{
  frame: number
  labels: string[]
  queries: WebGLQuery[]
  begun: number
  /** One query spans the whole frame, to learn how the pass times add up. */
  whole: boolean
}>

/** More frames than this in flight mean that the GPU is behind or never answers. */
const inFlight = 4
/** Frames that must agree on whether passes overlap before the question is settled. */
const agreement = 3

/** Tells from the lengths of all passes and of a whole frame whether passes overlap: 1 when
 * they do, -1 when they follow each other, 0 when it cannot be told.
 *
 * WebGL measures how long an interval was but not when it began. On tiled GPUs the vertex
 * work of a pass runs long before its pixels, so its interval also covers what other passes
 * did in between: on an M1, 30 equal passes were reported as 13 times the frame. */
export function judgeOverlap(lengths: readonly number[], whole: number): -1 | 0 | 1 {
  if (lengths.length < 2 || !whole) return 0
  const ratio = lengths.reduce((total, length) => total + length, 0) / whole
  return ratio > 1.5 ? 1 : ratio < 1.25 ? -1 : 0
}

/** Lays intervals end to end, as begin and end of each. */
export function placePasses(lengths: readonly number[]): bigint[] {
  // The clock starts at 1, because 0 means a missing reading.
  let now = 1n
  return lengths.flatMap((length) => [now, (now += BigInt(length))])
}

/** Measures frames, and their raster passes and `present` where that is possible. */
export class Timer {
  private readonly pending: Sample[] = []
  private readonly idle: WebGLQuery[] = []
  private open: Sample | null = null
  private running = false
  private grouped = false
  private nextGroup = -1
  group<T>(draw: () => T) {
    if (this.grouped || this.open) throw Error('Elapsed queries cannot nest')
    const query = this.nextGroup--
    this.begin(query)
    if (this.open) Object.assign(this.open, { whole: true })
    this.grouped = true
    try {
      const value = draw()
      this.grouped = false
      this.end()
      return { value, query }
    } catch (error) {
      this.grouped = false
      this.cancel()
      throw error
    }
  }
  private latest: FrameTiming | null = null
  /** Length of the last frame that was measured as a whole, ns. */
  private whole = 0
  /** Sum of the judgements so far. */
  private overlap = 0
  private lastWhole = false

  private skipped: { frame: number; started: boolean } | undefined
  private readonly notify: ReturnType<typeof observeTiming>

  constructor(
    private readonly gl: GL,
    private readonly query: TimerQuery | null,
    private readonly onTiming?: (observation: TimingObservation) => void,
  ) {
    this.notify = observeTiming(onTiming)
  }

  /** Starts the measurement of one frame, which may reach the GPU in several parts. */
  begin(frame: number) {
    if (this.grouped) return
    this.collect()
    this.cancel()
    if (this.query && this.pending.length >= inFlight) {
      if (this.onTiming) this.skipped = { frame, started: false }
      return
    }
    // Queries cannot nest, so frames take turns until it is clear which kind is worth it.
    const settled = Math.abs(this.overlap) >= agreement
    const whole = !!this.onTiming || (settled ? this.overlap > 0 : !this.lastWhole)
    this.lastWhole = whole
    this.open = { frame, labels: [], queries: [], begun: performance.now(), whole }
  }

  private start(sample: Sample) {
    const item = this.idle.pop() ?? this.gl.createQuery()!
    sample.queries.push(item)
    this.gl.beginQuery(this.query!.TIME_ELAPSED_EXT, item)
    this.running = true
  }
  private stop() {
    if (this.running) this.gl.endQuery(this.query!.TIME_ELAPSED_EXT)
    this.running = false
  }

  pass(label: string, run: () => void) {
    const { open } = this
    if (!open) {
      if (this.skipped) this.skipped.started = true
      return run()
    }
    open.labels.push(label)
    if (!this.query) return run()
    if (!open.whole || !open.queries.length) this.start(open)
    try {
      run()
    } finally {
      if (!open.whole) this.stop()
    }
  }

  /** Forgets a frame that was never submitted. */
  cancel() {
    if (this.grouped) return
    this.skipped = undefined
    this.stop()
    if (this.open) this.idle.push(...this.open.queries)
    this.open = null
  }

  end() {
    if (this.grouped) return
    if (this.skipped !== undefined) {
      if (this.skipped.started) this.notify.missing(this.skipped.frame, 'saturated')
      this.skipped = undefined
      return
    }
    this.stop()
    const { open } = this
    this.open = null
    if (!open?.labels.length) return
    if (this.query) this.pending.push(open)
    else {
      this.notify.missing(open.frame, 'unsupported')
      this.publish(unmeasuredFrame(open.frame, open.labels))
    }
  }

  private invalidate(reason: 'lost' | 'disjoint') {
    for (const { frame, queries } of this.pending.splice(0)) {
      this.notify.missing(frame, reason)
      this.idle.push(...queries)
    }
  }

  lost() {
    this.invalidate('lost')
  }

  private collect() {
    const { gl, query, pending } = this
    if (!query || !pending.length) return
    const ready = (item: WebGLQuery) => gl.getQueryParameter(item, gl.QUERY_RESULT_AVAILABLE) as boolean
    // Reading the flag clears it, and it spoils even the queries that are not yet ready.
    if (gl.getParameter(query.GPU_DISJOINT_EXT)) return this.invalidate('disjoint')
    for (let i = 0; i < pending.length;) {
      const sample = pending[i]!
      if (!sample.queries.every(ready)) {
        // Diagnostic pass queries need their preceding whole query for the overlap vote.
        if (!this.onTiming) break
        i++
        continue
      }
      pending.splice(i, 1)
      const lengths = sample.queries.map((item) => gl.getQueryParameter(item, gl.QUERY_RESULT) as number)
      this.idle.push(...sample.queries)
      if (lengths.some((length) => !Number.isSafeInteger(length) || length < 0))
        this.notify.missing(sample.frame, 'incomplete')
      else this.evaluate(sample, lengths)
    }
  }

  private evaluate({ frame, labels, begun, whole }: Sample, lengths: readonly number[]) {
    const wall = performance.now() - begun
    if (whole) {
      this.whole = lengths[0]!
      const elapsed = { nanoseconds: this.whole, collectionMs: wall, passCount: labels.length }
      const timing = measuredFrame(frame, labels.slice(0, 1), placePasses(lengths), wall)
      if (!timing) return this.notify.missing(frame, 'range', elapsed)
      // Of several passes only the total is known, and no share of it can be made up.
      const known = labels.length === 1
      const result = known ? timing : { ...unmeasuredFrame(frame, labels), gpu: timing.gpu }
      this.notify.measured(result, elapsed)
      if (frame < 0) return
      if (!this.onTiming || !this.latest || this.latest.frame <= frame) this.publish(result)
      return
    }
    const settled = Math.abs(this.overlap) >= agreement
    const judged = settled ? Math.sign(this.overlap) : judgeOverlap(lengths, this.whole)
    if (!settled) this.overlap += judged
    if (judged >= 0 && lengths.length > 1) return
    const timing = measuredFrame(frame, labels, placePasses(lengths), wall)
    if (timing) this.publish(timing)
  }

  /** Several encoders may belong to one frame, for example one per view. */
  private publish(timing: FrameTiming) {
    const { latest } = this
    if (latest?.frame !== timing.frame) return void (this.latest = timing)
    const start = latest.passes.reduce((end, pass) => Math.max(end, pass.end), 0)
    this.latest = {
      frame: timing.frame,
      gpu: latest.gpu === null || timing.gpu === null ? null : latest.gpu + timing.gpu,
      passes: [
        ...latest.passes,
        ...timing.passes.map((pass) =>
          pass.milliseconds === null
            ? pass
            : { ...pass, begin: pass.begin + start, end: pass.end + start },
        ),
      ],
    }
  }

  result(alive: boolean) {
    if (alive) this.collect()
    return this.latest
  }

  dispose() {
    this.lost()
    this.cancel()
    for (const item of [...this.pending.flatMap(({ queries }) => queries), ...this.idle])
      this.gl.deleteQuery(item)
    this.pending.length = this.idle.length = 0
  }
}
