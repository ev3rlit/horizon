import { curve, type Curve } from '../curves/index.js'
import { EngineFault, issue } from '../result.js'
function finite(x: number) {
  if (!Number.isFinite(x)) throw new EngineFault(issue('time.range'))
  return x
}
function duration(x: number) {
  if (!(x > 0)) throw new EngineFault(issue('time.period'))
  return finite(x)
}
/** Wrap time into a half-open period including negative times. */
function loop(t: number, d: number) {
  const n = finite(t) % duration(d)
  return n < 0 ? n + d : n || 0
}
export type ClockRate = Readonly<{ numerator: number; denominator: number }>
export type TimedSample = Readonly<{ at: number; value: number }>
export type DelayBuffer = Readonly<{
  duration: number
  capacity: number
  initial: number
  at: number
  held: TimedSample | null
  pending: readonly TimedSample[]
}>
export type SamplingClock = Readonly<{ clock: string; hz: number; origin?: number }>
export type ClockSamples = SamplingClock & Readonly<{ samples: readonly TimedSample[] }>
export type ClockReading = SamplingClock & Readonly<{ at: number }>
export type ClockAnchors = Readonly<{ duration: number; markers: readonly { id: string; at: number }[] }>
export type Resampled = Readonly<{
  at: number
  value: number
  sourceAt: number
  age: number
  nextAt?: number
}>
/** Scale seconds directly, or integer ticks about an origin using a signed ratio. Half ticks go to the later tick. */
function scale(t: number, k: number): number
function scale(rate: ClockRate, origin: number, tick: number): number
function scale(rate: ClockRate | number, origin: number, tick?: number) {
  if (typeof rate === 'number') return finite(rate * origin)
  const { numerator: n, denominator: d } = rate
  if (![n, d, origin, tick].every(Number.isSafeInteger) || d <= 0 || tick === undefined)
    throw RangeError('time.rate')
  const den = BigInt(d),
    x = (BigInt(tick) - BigInt(origin)) * BigInt(n) + den / 2n
  const result = Number(BigInt(origin) + x / den - (x % den < 0n ? 1n : 0n))
  if (!Number.isSafeInteger(result)) throw RangeError('time.range')
  return result
}
function checked(s: TimedSample) {
  return Object.freeze({ at: finite(s.at), value: finite(s.value) })
}
/** Read a held or interpolated sample, preserving the last observed source timestamp and its age. */
function resample(index: number, hz: number): number
function resample(
  from: readonly TimedSample[],
  to: number,
  mode: 'hold' | 'linear',
  maxAge?: number,
): Resampled
function resample(
  from: ClockSamples,
  to: ClockReading,
  mode: 'hold' | 'linear',
  maxAgeSeconds?: number,
): Resampled & { clock: string; sourceClock: string }
function resample(
  from: number | readonly TimedSample[] | ClockSamples,
  to: number | ClockReading,
  mode?: 'hold' | 'linear',
  maxAge?: number,
): Resampled | number | (Resampled & { clock: string; sourceClock: string }) {
  if (typeof from === 'number' && typeof to === 'number') return finite(from / duration(to))
  if (typeof from !== 'number' && 'samples' in from && typeof to !== 'number') {
    if (
      !mode ||
      !from.clock ||
      !to.clock ||
      !Number.isSafeInteger(to.at) ||
      !from.samples.every((s) => Number.isSafeInteger(s.at))
    )
      throw RangeError('time.clock')
    const sourceZero = from.origin ?? 0,
      targetZero = to.origin ?? 0
    if (
      ![sourceZero, targetZero, from.hz, to.hz].every(Number.isSafeInteger) ||
      from.hz <= 0 ||
      to.hz <= 0
    )
      throw RangeError('time.clock')
    // Keep the rational cursor exact until a bracket has been chosen. For example,
    // (29 / 50) * 100 rounds below the source tick 58 in binary64.
    const denominator = BigInt(to.hz)
    const cursor =
      BigInt(sourceZero) * denominator + (BigInt(to.at) - BigInt(targetZero)) * BigInt(from.hz)
    const stamp = (s: TimedSample) => BigInt(s.at) * denominator
    const index = from.samples.findLastIndex((s) => stamp(s) <= cursor)
    if (index < 0 || !['linear', 'hold'].includes(mode)) throw RangeError('time.sample')
    for (const [i, s] of from.samples.entries()) {
      finite(s.value)
      if (i && s.at <= from.samples[i - 1].at) throw RangeError('time.order')
    }
    const left = from.samples[index],
      right = from.samples[index + 1]
    const delta = cursor - stamp(left),
      age = finite(Number(delta) / Number(denominator * BigInt(from.hz)))
    if (maxAge !== undefined && age > finite(maxAge)) throw RangeError('time.stale')
    const common = { at: to.at, clock: to.clock, sourceClock: from.clock, sourceAt: left.at, age }
    if (mode === 'hold' || delta === 0n) return Object.freeze({ ...common, value: left.value })
    if (!right) throw RangeError('time.bracket')
    const fraction = Number(delta) / Number(stamp(right) - stamp(left))
    return Object.freeze({
      ...common,
      nextAt: right.at,
      value: finite((1 - fraction) * left.value + fraction * right.value),
    })
  }
  if (typeof to !== 'number' || typeof from === 'number' || 'samples' in from)
    throw RangeError('time.clock')
  finite(to)
  if (
    (mode !== 'hold' && mode !== 'linear') ||
    !from.length ||
    from[0].at > to ||
    (maxAge !== undefined && finite(maxAge) < 0)
  )
    throw RangeError('time.sample')
  let i = 0
  for (const [j, s] of from.entries()) {
    finite(s.at)
    finite(s.value)
    if (j && s.at <= from[j - 1].at) throw RangeError('time.order')
    if (s.at <= to) i = j
  }
  const a = from[i],
    b = from[i + 1],
    age = finite(to - a.at)
  if (maxAge !== undefined && age > maxAge) throw RangeError('time.stale')
  if (mode === 'linear' && age > 0) {
    if (!b) throw RangeError('time.bracket')
    return Object.freeze({
      at: to,
      value: remap(to, a.at, b.at, a.value, b.value),
      sourceAt: a.at,
      nextAt: b.at,
      age,
    })
  }
  return Object.freeze({ at: to, value: a.value, sourceAt: a.at, age })
}
/** Shift a timestamp or advance a bounded FIFO. A rejected input leaves the previous snapshot unchanged. */
function delay(t: number, seconds: number): number
function delay(
  seconds: number,
  initial: number,
  stream: { sample: TimedSample; capacity: number; state?: DelayBuffer },
): {
  value: number
  sourceAt: number | null
  age: number | null
  state: DelayBuffer
}
function delay(
  seconds: number,
  initial: number,
  stream?: { sample: TimedSample; capacity: number; state?: DelayBuffer },
) {
  if (!stream) return finite(seconds - initial)
  const { state: prev, capacity } = stream,
    input = checked(stream.sample)
  finite(initial)
  if (finite(seconds) < 0 || !Number.isSafeInteger(capacity) || capacity < 1)
    throw RangeError('time.capacity')
  if (
    prev &&
    (prev.capacity !== capacity ||
      prev.duration !== seconds ||
      prev.initial !== initial ||
      finite(prev.at) >= input.at ||
      prev.pending.length > capacity)
  )
    throw RangeError('time.state')
  let held = prev?.held ? checked(prev.held) : null
  const pending: TimedSample[] = []
  const cutoff = finite(input.at - seconds)
  if (prev) {
    const old = finite(prev.at - seconds)
    if (held && held.at > old) throw RangeError('time.state')
    let last = old
    for (const s of prev.pending) {
      if (s.at <= last || s.at > prev.at) throw RangeError('time.state')
      last = s.at
      if (s.at <= cutoff) held = checked(s)
      else pending.push(checked(s))
    }
    if ((prev.pending.at(-1) ?? prev.held)?.at !== prev.at) throw RangeError('time.state')
  }
  if (input.at <= cutoff) held = input
  else pending.push(input)
  if (pending.length > capacity) throw RangeError('time.overflow')
  const state = Object.freeze({
    duration: seconds,
    initial,
    capacity,
    at: input.at,
    held,
    pending: Object.freeze(pending),
  })
  return {
    value: held?.value ?? initial,
    sourceAt: held?.at ?? null,
    age: held ? finite(input.at - held.at) : null,
    state,
  }
}
/** Map a clock between intervals or split traversal of a seconds curve at every direction change. */
function remap(t: number, a: number, b: number, x: number, y: number): number
function remap(map: Curve, t: number): number
function remap(
  map: Curve,
  from: number,
  to: number,
): { value: number; spans: ReturnType<typeof curve.spans> }
function remap(t: number | Curve, a: number, b?: number, x?: number, y?: number) {
  if (typeof t === 'number') {
    if (b === undefined || x === undefined || y === undefined) throw RangeError('time.span')
    return finite(x + ((t - a) / duration(b - a)) * (y - x))
  }
  if (t.axis !== 's' || t.unit !== 's' || t.mode === 'step') throw RangeError('time.map')
  if (b === undefined) return curve.sample(t, a)
  return { value: curve.sample(t, b), spans: curve.spans(t, a, b) }
}
/** Transfer phase between named marker intervals, falling back to normalized duration only if explicitly selected. */
function synchronize(t: number, a: number, b: number, x: number, y: number): number
function synchronize(
  t: number,
  leader: ClockAnchors,
  follower: ClockAnchors,
  missing?: 'reject' | 'phase',
): number
function synchronize(
  t: number,
  a: number | ClockAnchors,
  b: number | ClockAnchors,
  x?: number | 'reject' | 'phase',
  y?: number,
) {
  if (typeof a === 'number' && typeof b === 'number' && typeof x === 'number' && y !== undefined)
    return remap(t, a, b, x, y)
  if (
    typeof a === 'number' ||
    typeof b === 'number' ||
    (x !== undefined && x !== 'phase' && x !== 'reject') ||
    finite(t) < 0 ||
    t > a.duration
  )
    throw RangeError('time.sync')
  for (const row of [a, b]) {
    duration(row.duration)
    const seen = new Set<string>()
    for (const [i, m] of row.markers.entries()) {
      if (
        !m.id ||
        seen.has(m.id) ||
        !(m.at >= 0 && m.at <= row.duration) ||
        (i > 0 && m.at <= row.markers[i - 1].at)
      )
        throw RangeError('time.anchor')
      seen.add(m.id)
    }
  }
  const at = new Map(b.markers.map((m) => [m.id, m.at]))
  let last = -Infinity
  for (const m of a.markers) {
    const match = at.get(m.id)
    if (match !== undefined) {
      if (match <= last) throw RangeError('time.anchorOrder')
      last = match
    }
  }
  for (let i = 1; i < a.markers.length; i++) {
    const p = a.markers[i - 1],
      q = a.markers[i]
    if (t < p.at || t > q.at) continue
    const l = at.get(p.id),
      r = at.get(q.id)
    if (l !== undefined && r !== undefined) return remap(t, p.at, q.at, l, r)
  }
  if (x === 'phase') return remap(t, 0, a.duration, 0, b.duration)
  throw RangeError('time.missingAnchor')
}
/** Round to a positive sampling frequency. Halfway values use the selected tie rule even below zero. */
function quantize(t: number, hz: number, mode: 'floor' | 'ceil' | 'nearest' | 'nearestEven' = 'floor') {
  const x = finite(t * duration(hz))
  if (!['floor', 'ceil', 'nearest', 'nearestEven'].includes(mode)) throw RangeError('time.round')
  const low = Math.floor(x)
  const n =
    mode === 'floor'
      ? low
      : mode === 'ceil'
        ? Math.ceil(x)
        : mode === 'nearestEven' && x - low === 0.5 && low % 2 === 0
          ? low
          : Math.round(x)
  return finite(n / hz) || 0
}
/** Local clocks in seconds. Markers belong to the arriving endpoint in either direction. */
export const time = {
  /** Shift the sample time by a signed interval. */
  offset: (t: number, s: number) => finite(t + s),
  /** Scale seconds or apply a rational clock rate to integer ticks relative to an origin. */
  scale,
  /** Reflect time around the specified end. */
  reverse: (t: number, end: number) => finite(end - t),

  /** Wrap a positive period in either direction, excluding its upper endpoint. */
  loop,
  /** Mirror successive periods about the endpoints. */
  pingPong: (t: number, d: number) => d - Math.abs(loop(t, 2 * d) - d),
  /** Constrain local time to a closed range. */
  clamp: (t: number, min: number, max: number) => {
    if (finite(max) < finite(min)) throw RangeError('time.range')
    return Math.min(max, Math.max(min, finite(t)))
  },
  /** Map an increasing time span to a unit interval without clamping. */
  normalize: (t: number, a: number, b: number) => remap(t, a, b, 0, 1),
  /** Quantize seconds with an explicit rounding and tie policy. */
  quantize,

  /** Map numeric spans or split a continuous seconds curve at interior clock reversals. */
  remap,
  /** Return the fraction completed in the current period. */
  phase: (t: number, d: number, offset = 0) => loop(t + offset, d) / d,
  /** Align a leader time to the matching follower interval. */
  synchronize,
  /** Convert sample indices to seconds or read a timestamped stream with an optional age bound. */
  resample,
  /** Shift a timestamp or return a delayed sample and its bounded buffer snapshot. */
  delay,
  /** Include only the arriving endpoint in a directed marker window. */
  window: (a: number, b: number, x: number) => {
    finite(a)
    finite(b)
    finite(x)
    return a < b ? a < x && x <= b : b <= x && x < a
  },
  /** Enumerate periodic marker crossings in traversal order within the supplied budget. */
  crossings(a: number, b: number, markers: readonly number[], period: number, limit = 4096) {
    duration(period)
    finite(a)
    finite(b)
    if (!Number.isSafeInteger(limit) || limit < 1 || new Set(markers).size !== markers.length)
      throw RangeError('time.markers')
    const result: { at: number; marker: number; cycle: number }[] = []
    for (const marker of markers) {
      if (!(marker >= 0 && marker < period)) throw RangeError('time.marker')
      const start = Math.floor((Math.min(a, b) - marker) / period),
        end = Math.ceil((Math.max(a, b) - marker) / period)
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end - start > limit + 1)
        throw RangeError('time.budget')
      for (let cycle = start; cycle <= end; cycle++) {
        const at = cycle * period + marker
        if (time.window(a, b, at)) result.push({ at, marker, cycle })
        if (result.length > limit) throw RangeError('time.budget')
      }
    }
    return result.sort((x, y) => (a < b ? x.at - y.at : y.at - x.at))
  },
}
