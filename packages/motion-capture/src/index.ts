/** Timestamped point observations. All timestamps and interpolation limits are in microseconds. @module */
import { transform, type Mat4, type Vec3 } from 'everlight-engine/spatial'

export type Calibration = Readonly<{ axis: Mat4; metersPerUnit: number; rest: string; latency: number }>
export type Observation = Readonly<{ value: Vec3; confidence: number; synthetic?: boolean }>
export type Packet = Readonly<{
  sourceTime: number
  received: number
  sequence: number
  channels: Readonly<Record<string, Observation>>
}>
export type Frame = Readonly<{
  at: number
  channels: Readonly<Record<string, Observation>>
  source?: Packet
}>
export type Take = Readonly<{ calibration: Calibration; frames: readonly Frame[] }>
const time = (n: number) => Number.isSafeInteger(n) && n >= 0
function calibrate(
  basis: { axis: Mat4; metersPerUnit: number },
  rest: string,
  latency: number,
): Calibration {
  if (
    !rest ||
    !basis.axis ||
    !(basis.metersPerUnit > 0 && Number.isFinite(basis.metersPerUnit)) ||
    !time(latency)
  )
    throw RangeError('capture.calibration')
  const m = basis.axis,
    inv = transform.inverse(m)
  if (
    m[12] ||
    m[13] ||
    m[14] ||
    [0, 1, 2].some((i) => [0, 1, 2].some((j) => Math.abs(m[4 * i + j] - inv[4 * j + i]) > 1e-8))
  )
    throw RangeError('capture.axis')
  return Object.freeze({
    axis: Object.freeze([...m]),
    metersPerUnit: basis.metersPerUnit,
    rest,
    latency,
  })
}
function observed(o: Observation) {
  if (
    !(o.confidence >= 0 && o.confidence <= 1) ||
    o.value.length !== 3 ||
    !o.value.every(Number.isFinite) ||
    o.synthetic
  )
    throw RangeError('capture.channel')
  return Object.freeze({ value: Object.freeze([...o.value]) as Vec3, confidence: o.confidence })
}
function open(calibration: Calibration) {
  const c = calibrate(calibration, calibration.rest, calibration.latency)
  const entries = new Map<number, Packet>()
  const times = new Set<number>()
  /** Store a raw packet once. An identical sequence replay returns false and conflicting duplicates throw. */
  function ingest(packet: Packet) {
    const { sequence, sourceTime, received } = packet
    if (![sequence, sourceTime, received].every(time)) throw RangeError('capture.time')
    const channels = Object.freeze(
      Object.fromEntries(
        Object.keys(packet.channels)
          .sort()
          .map((id) => {
            if (!id) throw RangeError('capture.id')
            return [id, observed(packet.channels[id])]
          }),
      ),
    )
    const saved = Object.freeze({ sequence, sourceTime, received, channels })
    const prior = entries.get(sequence)
    if (prior) {
      if (JSON.stringify(saved) !== JSON.stringify(prior))
        throw RangeError('capture.conflictingDuplicate')
      return false
    }
    if (times.has(sourceTime)) throw RangeError('capture.duplicateTime')
    times.add(sourceTime)
    entries.set(sequence, saved)
    return true
  }
  /** Convert received points to meters within the inclusive latency-adjusted window in microseconds. */
  function align(clock: number, window: number): Take {
    if (!time(clock) || !time(window)) throw RangeError('capture.window')
    const frames = [...entries.values()]
      .filter(
        (p) =>
          p.received <= clock &&
          p.sourceTime + c.latency <= clock &&
          p.sourceTime + c.latency >= clock - window,
      )
      .sort((a, b) => a.sourceTime - b.sourceTime)
      .map((source) => {
        const channels = Object.fromEntries(
          Object.entries(source.channels).map(([id, o]) => {
            const p = transform.applyVector(c.axis, o.value)
            return [
              id,
              Object.freeze({
                value: Object.freeze(p.map((x) => x * c.metersPerUnit)) as Vec3,
                confidence: o.confidence,
                synthetic: false,
              }),
            ]
          }),
        )
        return Object.freeze({
          at: source.sourceTime + c.latency,
          channels: Object.freeze(channels),
          source,
        })
      })
    return Object.freeze({ calibration: c, frames: Object.freeze(frames) })
  }
  return { ingest, align }
}
export type CaptureSession = ReturnType<typeof open>

/** No extrapolation. Resolve each channel against its two original endpoints,
 * never bridging a long gap by chaining generated samples. */
function fillGaps(
  take: Take,
  maxGap: number,
  method: 'linear',
  requests: readonly number[] = take.frames.map((f) => f.at),
): Take {
  if (!time(maxGap) || method !== 'linear' || !requests.every(time)) throw RangeError('capture.gap')
  const frames = new Map(take.frames.map((f) => [f.at, f]))
  const ids = new Set(take.frames.flatMap((f) => Object.keys(f.channels)))
  const raw = new Map(
    [...ids].map((k) => [
      k,
      take.frames.filter((f) => Object.hasOwn(f.channels, k) && !f.channels[k].synthetic),
    ]),
  )
  const result = [...new Set([...requests, ...frames.keys()])]
    .sort((a, b) => a - b)
    .map((at) => {
      const original = frames.get(at)
      const channels = { ...original?.channels }
      for (const [id, list] of raw) {
        if (Object.hasOwn(channels, id)) continue
        const i = list.findIndex((f) => f.at > at)
        if (i < 1) continue
        const left = list[i - 1],
          right = list[i],
          span = right.at - left.at
        if (span > maxGap) continue
        const t = (at - left.at) / span,
          a = left.channels[id],
          b = right.channels[id]
        const value = Object.freeze(a.value.map((x, j) => x + t * (b.value[j] - x))) as Vec3
        Object.defineProperty(channels, id, {
          value: Object.freeze({
            value,
            confidence: Math.min(a.confidence, b.confidence),
            synthetic: true,
          }),
          enumerable: true,
        })
      }
      return Object.freeze({ at, channels: Object.freeze(channels), source: original?.source })
    })
  return Object.freeze({ ...take, frames: Object.freeze(result) })
}
/** Least-squares translation of a rigid marker cluster, with a known orientation. */
function solveMarkers(take: Take, rig: Readonly<Record<string, Vec3>>) {
  return take.frames.map((frame) => {
    const hits = Object.entries(rig).filter(
      ([k]) => Object.hasOwn(frame.channels, k) && frame.channels[k].confidence > 0,
    )
    if (!hits.length) throw RangeError('capture.noMarkers')
    const total = hits.reduce((t, [k]) => t + frame.channels[k].confidence, 0)
    const mean = [0, 0, 0]
    for (const [k, p] of hits) {
      const o = frame.channels[k]
      for (let i = 0; i < 3; i++) mean[i] += ((o.value[i] - p[i]) * o.confidence) / total
    }
    const rms = Math.sqrt(
      hits.reduce(
        (sum, [k, p]) =>
          sum +
          frame.channels[k].confidence *
            p.reduce((s, x, i) => s + (x + mean[i] - frame.channels[k].value[i]) ** 2, 0),
        0,
      ) / total,
    )
    if (!Number.isFinite(rms)) throw RangeError('capture.marker')
    return { at: frame.at, translation: mean, residual: rms }
  })
}
export const capture = {
  /** Validate the rest reference, positive unit scale and latency in microseconds. The axis basis must be orthogonal with no translation. */
  calibrate,
  /** Open an isolated packet buffer using a snapshot of the calibration. */
  open,
  /** Add a raw packet to a session. Replaying an identical sequence returns false and conflicting duplicates throw. */
  ingest: (source: CaptureSession, packet: Packet) => source.ingest(packet),
  /** Return received points in meters, ordered by source time. The latency-adjusted window includes both endpoints. */
  align: (source: CaptureSession, clock: number, window: number) => source.align(clock, window),
  /** Interpolate missing channels between original observations at most maxGap microseconds apart. Synthetic samples cannot extend a gap. */
  fillGaps,
  /** Estimate translation and RMS error for a fixed-orientation marker rig. Each frame needs a matching marker with positive confidence. */
  solveMarkers,
}
