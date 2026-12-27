/** Non-destructive scalar editing over motion clips. Track times are seconds. @module */
import { clip, type MotionClip } from '@everlight/motion'
import { curve, type Curve, type CurveKey } from 'everlight-engine/curves'

function edit(track: Curve, keys: readonly CurveKey[]) {
  if (!keys.length) throw RangeError('edit.empty')
  return curve.keyframes(keys, track.axis, track.unit, track.mode)
}
function unlocked(track: Curve, i: number) {
  if (!Number.isInteger(i) || !track.keys[i] || track.keys[i].locked) throw RangeError('edit.lock')
  return track.keys[i]
}
/** Insert a scalar key in time order. The new time must be distinct from existing key times. */
function insert(track: Curve, t: number, value: number) {
  return edit(
    track,
    [...track.keys, { x: t, y: value }].sort((a, b) => a.x - b.x),
  )
}
/** Remove an unlocked key by index. At least one key must remain. */
function remove(i: number, track: Curve) {
  unlocked(track, i)
  return edit(
    track,
    track.keys.filter((_, j) => i !== j),
  )
}
/** Move an unlocked key to a new time while preserving strict key order. */
function move(i: number, t: number, track: Curve) {
  unlocked(track, i)
  return edit(
    track,
    track.keys.map((k, j) => (j === i ? { ...k, x: t } : k)),
  )
}
/** Scale selected values around a pivot and scale their slopes by the same factor. Every selected key must be unlocked. */
function scale(selection: readonly number[], pivot: number, factor: number, track: Curve) {
  if (![pivot, factor].every(Number.isFinite)) throw RangeError('edit.scale')
  const selected = new Set(selection)
  for (const i of selected) unlocked(track, i)
  return edit(
    track,
    track.keys.map((k, i) =>
      selected.has(i)
        ? {
            ...k,
            y: pivot + (k.y - pivot) * factor,
            ...(k.inSlope !== undefined && { inSlope: k.inSlope * factor }),
            ...(k.outSlope !== undefined && { outSlope: k.outSlope * factor }),
          }
        : k,
    ),
  )
}
/** Set incoming and outgoing slopes on an unlocked Hermite key. */
function tangent(i: number, left: number, right: number, track: Curve) {
  if (track.mode !== 'hermite') throw RangeError('edit.interpolation')
  unlocked(track, i)
  return edit(
    track,
    track.keys.map((k, j) => (j === i ? { ...k, inSlope: left, outSlope: right } : k)),
  )
}
/** Round unlocked key times to the nearest positive grid interval. Coincident key times are rejected. */
function snap(grid: number, track: Curve) {
  if (!(grid > 0 && Number.isFinite(grid))) throw RangeError('edit.grid')
  return edit(
    track,
    track.keys.map((k) => (k.locked ? k : { ...k, x: Math.round(k.x / grid) * grid })),
  )
}
/** Simplify a curve and measure the maximum error at the original keys. Locked sample times must retain their values within 1e-10. */
function reduce(tolerance: number, track: Curve, locks: readonly number[] = []) {
  const value = curve.simplify(track, tolerance)
  if (locks.some((t) => Math.abs(curve.sample(track, t) - curve.sample(value, t)) > 1e-10))
    throw RangeError('edit.contactLoss')
  const maximum = track.keys.reduce((s, k) => Math.max(s, Math.abs(k.y - curve.sample(value, k.x))), 0)
  return { value, removed: track.keys.length - value.keys.length, maximum }
}
export const keyframe = {
  insert,

  remove,

  move,

  scale,

  tangent,

  snap,

  reduce,
}

type Span = readonly [number, number]
export type Take = Readonly<{ revision: number; value: MotionClip; previous?: Take; operation: string }>
function revision(value: MotionClip, operation = 'source', previous?: Take): Take {
  return Object.freeze({
    value: clip.validate(value),
    operation,
    previous,
    revision: (previous?.revision ?? -1) + 1,
  })
}
function layer(mask: Readonly<Record<string, number>>, overlay: MotionClip, base: Take) {
  if (base.value.duration !== overlay.duration) throw RangeError('edit.span')
  const channels = { ...base.value.channels }
  for (const [name, weight] of Object.entries(mask)) {
    if (!Object.hasOwn(channels, name) || !Object.hasOwn(overlay.channels, name))
      throw RangeError('edit.channel')
    const old = channels[name],
      next = curve.blend(old, overlay.channels[name], weight)
    for (const k of old.keys)
      if (k.locked && curve.sample(next, k.x) !== k.y) throw RangeError('edit.contactLoss')
    channels[name] = edit(
      next,
      next.keys.map((k) => (old.keys.some((o) => o.locked && o.x === k.x) ? { ...k, locked: true } : k)),
    )
  }
  return revision(clip.define(base.value.duration, channels, base.value.markers), 'layer', base)
}
function trim(span: Span, base: Take) {
  return revision(clip.trim(base.value, ...span), 'trim', base)
}
function undo(t: Take) {
  if (!t.previous) throw RangeError('edit.noHistory')
  return t.previous
}
/** Resample a span at a fixed rate and report nonlinear channels. The span may require at most one million sampling intervals. */
function bake(source: MotionClip, span: Span, rate: number) {
  const view = clip.trim(source, ...span)
  const n = Math.ceil(view.duration * rate)
  if (!Number.isSafeInteger(n) || n <= 0 || n > 1000000) throw RangeError('edit.rate')
  const value = clip.bake(
    view,
    Array.from({ length: n }, (_, i) => i / rate),
  )
  return {
    value,
    span,
    rate,
    losses: Object.keys(view.channels)
      .filter((k) => view.channels[k].mode !== 'linear')
      .map((channel) => ({ channel, action: 'resampled' })),
  }
}
/** Sample clip channels in request order without dispatching marker events. */
function preview(source: MotionClip, requests: readonly number[]) {
  return requests.map((at) => ({ at, channels: clip.sample(source, at), events: [] as never[] }))
}
export type RecordedFrame = {
  at: number
  committed: boolean
  channels: Readonly<Record<string, number>>
}
/** Copy committed frames at exact clock times and list missing samples. The clock must increase strictly within the span. */
function record(source: readonly RecordedFrame[], span: Span, clock: readonly number[]) {
  const known = new Map<number, RecordedFrame>()
  for (const f of source) {
    if (!f.committed) continue
    if (!Number.isFinite(f.at) || !Object.values(f.channels).every(Number.isFinite))
      throw RangeError('edit.frame')
    if (known.has(f.at)) throw RangeError('edit.duplicate')
    known.set(f.at, f)
  }
  const missing: number[] = [],
    frames: RecordedFrame[] = []
  for (const [i, at] of clock.entries()) {
    if (!Number.isFinite(at) || at < span[0] || at > span[1] || (i && at <= clock[i - 1]))
      throw RangeError('edit.clock')
    const input = known.get(at)
    if (!input) missing.push(at)
    else frames.push(Object.freeze({ ...input, channels: Object.freeze({ ...input.channels }) }))
  }
  return { frames, missing }
}
/** Record an authorized capture session against its clock. A nonempty rest reference is required. */
function capture(
  session: { granted: boolean; frames: readonly RecordedFrame[]; clock: readonly number[] },
  calibration: { rest: string },
) {
  if (!session.granted || !calibration.rest) throw RangeError('edit.capture')
  return { ...record(session.frames, [0, Infinity], session.clock), rest: calibration.rest }
}
/** Apply filters in order and measure the resulting channel error. Marker and lock times must retain their values within 1e-10. */
function clean(
  filters: readonly ('smooth' | 'reduce')[],
  locks: readonly number[],
  base: Take,
  tolerance = 0,
) {
  const channels = Object.fromEntries(
    Object.entries(base.value.channels).map(([id, track]) => {
      let k = track
      for (const filter of filters) {
        if (filter !== 'smooth' && filter !== 'reduce') throw RangeError('edit.filter')
        k = filter === 'smooth' ? curve.smooth(k) : reduce(tolerance, k, locks).value
      }
      for (const t of [...locks, ...base.value.markers.map((m) => m.at)])
        if (Math.abs(curve.sample(k, t) - curve.sample(track, t)) > 1e-10)
          throw RangeError('edit.contactLoss')
      return [id, k]
    }),
  )
  const next = revision(clip.define(base.value.duration, channels, base.value.markers), 'clean', base)
  return { value: next, loss: compare(base.value, next.value) }
}
/** Find the largest channel error at either clip’s key times. Durations, channel names and units must match. */
function compare(a: MotionClip, b: MotionClip, metric = (a: number, b: number) => Math.abs(a - b)) {
  if (a.duration !== b.duration || Object.keys(a.channels).length !== Object.keys(b.channels).length)
    throw RangeError('edit.correspondence')
  let maximum = 0,
    at = 0,
    channel = ''
  for (const [id, k] of Object.entries(a.channels)) {
    const other = b.channels[id]
    if (!Object.hasOwn(b.channels, id) || other.unit !== k.unit) throw RangeError('edit.channel')
    for (const x of new Set([...k.keys, ...other.keys].map((p) => p.x))) {
      const error = metric(curve.sample(k, x), curve.sample(other, x))
      if (!(error >= 0 && Number.isFinite(error))) throw RangeError('edit.metric')
      if (error > maximum) {
        maximum = error
        at = x
        channel = id
      }
    }
  }
  return { maximum, at, channel }
}
/** Fit one scalar drive per independent group by least squares. */
function fitControls(
  samples: readonly { at: number; channels: Readonly<Record<string, number>> }[],
  rig: Readonly<Record<string, { control: string; gain: number; offset: number }>>,
  locks: Readonly<Record<string, number>> = {},
) {
  const ids = [...new Set(Object.values(rig).map((r) => r.control))]
  return samples.map((s) => {
    const ambiguous: string[] = []
    const controls = Object.fromEntries(
      ids.map((id) => {
        let numerator = 0,
          denominator = 0
        for (const [key, r] of Object.entries(rig))
          if (r.control === id) {
            numerator += r.gain * (s.channels[key] - r.offset)
            denominator += r.gain ** 2
          }
        if (!denominator && !Object.hasOwn(locks, id)) ambiguous.push(id)
        return [id, Object.hasOwn(locks, id) ? locks[id] : denominator ? numerator / denominator : 0]
      }),
    )
    const residual = Math.hypot(
      ...Object.entries(rig).map(([k, r]) => controls[r.control] * r.gain + r.offset - s.channels[k]),
    )
    if (!Number.isFinite(residual)) throw RangeError('edit.controls')
    return { at: s.at, controls, residual, ambiguous }
  })
}
export const take = {
  /** Start a validated clip history or append a revision linked to its predecessor. */
  revision,
  /** Blend masked channels from an equal-duration clip. Locked base keys must keep their values. */
  layer,
  /** Create a trimmed revision of a take using a span in seconds. */
  trim,
  /** Return the preceding take. The source revision has no undo step. */
  undo,
  /** Fit independent affine controls to each sample by least squares. Unlocked controls with zero gain are reported as ambiguous. */
  fitControls,

  compare,
}
export const animation = {
  bake,

  record,

  capture,

  clean,
  /** Find the largest channel error at either clip’s key times. Durations, channel names and units must match. */
  compare,

  preview,
}
