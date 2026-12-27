/** Named scalar tracks, marker synchronization, pose transitions and root requests. @module */
import { curve, type Curve, type CurveKey, type CurveSpan } from 'everlight-engine/curves'
import { createPlayback } from './transition.js'
export type {
  TransitionState,
  TransitionOptions,
  TransitionAction,
  TransitionFrame,
} from './transition.js'
import { encode, decode, measureLoss, type ClipCodec } from './codec.js'
export type { ClipCodec, ClipLoss } from './codec.js'
import { measureWorldLoss, type WorldMetric } from './world-loss.js'
export type { JointBinding, WorldMetric, WorldLoss } from './world-loss.js'
import { time } from 'everlight-engine/time'
import { pose, type LocalPose, type PosePatch, type Mask } from '@everlight/pose'
import { trajectory } from '@everlight/trajectory'
import * as travel from './root.js'
export type {
  RootAxes,
  RootSpan,
  ExtractedRoot,
  RootPlacement,
  ApprovedRoot,
  RootSegment,
  WarpWindow,
  StrideAnchor,
  StrideResult,
} from './root.js'
export type MotionMarker = Readonly<{ id: string; at: number }>
export type MotionClip = Readonly<{
  duration: number
  channels: Readonly<Record<string, Curve>>
  markers: readonly MotionMarker[]
}>
/** Combine time-labelled channels with distinct named markers in a positive duration. */
function define(
  duration: number,
  channels: MotionClip['channels'],
  markers: MotionClip['markers'] = [],
): MotionClip {
  if (
    !(duration > 0 && Number.isFinite(duration)) ||
    !Object.keys(channels).length ||
    Object.entries(channels).some(
      ([name, c]) =>
        !name ||
        !c ||
        !c.keys.length ||
        c.axis !== 's' ||
        c.keys[0].x < 0 ||
        c.keys.at(-1)!.x > duration,
    )
  )
    throw RangeError('motion.clip')
  const seen = new Set<string>()
  for (const { id, at } of markers) {
    if (!id || !Number.isFinite(at) || !(at >= 0 && at <= duration) || seen.has(id))
      throw RangeError('motion.marker')
    seen.add(id)
  }
  return Object.freeze({
    duration,
    channels: Object.freeze(
      Object.fromEntries(
        Object.entries(channels).map(([id, k]) => [id, curve.keyframes(k.keys, k.axis, k.unit, k.mode)]),
      ),
    ),
    markers: Object.freeze(markers.map((m) => Object.freeze({ ...m })).sort((a, b) => a.at - b.at)),
  })
}
/** Evaluate every channel at the requested time without advancing playback. */
function sample(c: MotionClip, t: number) {
  return Object.fromEntries(Object.entries(c.channels).map(([id, k]) => [id, curve.sample(k, t)]))
}
function channels(c: MotionClip, op: (k: Curve, name: string) => Curve) {
  return Object.fromEntries(Object.entries(c.channels).map(([id, k]) => [id, op(k, id)]))
}
/** Isolate an interval and shift retained keys and markers to local time. */
function trim(c: MotionClip, start: number, end: number) {
  if (!(start >= 0 && start < end && end <= c.duration)) throw RangeError('motion.trim')
  return define(
    end - start,
    channels(c, (k) => {
      const keys = [...k.keys]
      if (keys[0].x > start) {
        if (k.mode === 'hermite') keys[0] = { ...keys[0], inSlope: 0 }
        keys.unshift({ x: start, y: keys[0].y })
      }
      if (keys.at(-1)!.x < end) {
        if (k.mode === 'hermite') keys[keys.length - 1] = { ...keys.at(-1)!, outSlope: 0 }
        keys.push({ x: end, y: keys.at(-1)!.y })
      }
      return curve.remap(
        curve.trim(curve.keyframes(keys, k.axis, k.unit, k.mode), start, end),
        -start,
        1,
      )
    }),
    c.markers.filter((m) => m.at >= start && m.at <= end).map((m) => ({ ...m, at: m.at - start })),
  )
}
/** Simplify keyed samples to an absolute error bound. */
function reduceKeys(c: MotionClip, tolerance: number) {
  if (!(tolerance >= 0 && Number.isFinite(tolerance))) throw RangeError('motion.tolerance')
  const out = define(
    c.duration,
    channels(c, (k) => {
      if (k.mode !== 'linear') return k
      const reduced = curve.simplify(k, tolerance)
      if (c.markers.some((m) => Math.abs(curve.sample(k, m.at) - curve.sample(reduced, m.at)) > 1e-10))
        throw RangeError('motion.contactLoss')
      return reduced
    }),
    c.markers,
  )
  return Object.freeze({ ...out, loss: measureLoss(c, out) })
}
/** Bake continuous channels to linear keys at requested and protected times. */
function resample(c: MotionClip, times: readonly number[]) {
  const axis = [...new Set([0, ...times, ...c.markers.map((m) => m.at), c.duration])].sort(
    (x, y) => x - y,
  )
  const out = define(
    c.duration,
    channels(c, (k) => curve.resample(k, axis)),
    c.markers,
  )
  return Object.freeze({ ...out, loss: measureLoss(c, out) })
}
/** Merge disjoint channels sharing one duration. */
function merge(a: MotionClip, b: MotionClip) {
  if (a.duration !== b.duration || Object.keys(a.channels).some((k) => Object.hasOwn(b.channels, k)))
    throw RangeError('motion.overlap')
  return define(a.duration, { ...a.channels, ...b.channels }, [...a.markers, ...b.markers])
}
/** Append compatible channels with continuous values and distinct marker names. */
function concat(a: MotionClip, b: MotionClip) {
  if (Object.keys(a.channels).length !== Object.keys(b.channels).length)
    throw RangeError('motion.channels')
  return define(
    a.duration + b.duration,
    channels(a, (k, id) => {
      const next = b.channels[id]
      if (!next || next.keys[0].x !== 0 || k.keys.at(-1)!.x !== a.duration)
        throw RangeError('motion.seam')
      return curve.concat(k, next)
    }),
    [...a.markers, ...b.markers.map((m) => ({ ...m, at: m.at + a.duration }))],
  )
}
/** Validate a versioned tuple stream and restore immutable scalar tracks. */
function decompress(blob: Uint8Array) {
  const c = decode(blob)
  return define(c.duration, c.channels, c.markers)
}
/** Reduce keys, round-trip the chosen representation, then bound the observed loss. */
function compress(
  first: MotionClip | ClipCodec,
  tolerance: number,
  input?: MotionClip,
  metric?: WorldMetric,
) {
  const codec = typeof first === 'string' ? first : 'linear-f64'
  const c = typeof first === 'string' ? input : first
  if (!c || (typeof first !== 'string' && input)) throw RangeError('motion.codec')
  const blob = encode(reduceKeys(c, tolerance), codec)
  const decoded = decompress(blob),
    loss = measureLoss(c, decoded)
  if (loss.contact > 1e-10) throw RangeError('motion.contactLoss')
  if (loss.maximum > tolerance) throw RangeError('motion.compressionLoss')
  const world = metric ? measureWorldLoss(c, decoded, loss, metric) : undefined
  return Object.freeze({
    ...decoded,
    codec,
    blob,
    loss: Object.freeze({ ...loss, ...(world ? { world } : {}) }),
  })
}
/** Preserve sample policy and measure continuous error between baked keys. */
function bake(
  c: MotionClip,
  times: readonly number[],
  sourceRevision?: string | number,
  metric?: WorldMetric,
) {
  if (
    sourceRevision !== undefined &&
    (typeof sourceRevision === 'number' ? !Number.isSafeInteger(sourceRevision) : !sourceRevision)
  )
    throw RangeError('motion.revision')
  const out = resample(c, times)
  const sampledAt = Object.freeze(Object.values(out.channels)[0].keys.map((k) => k.x))
  const world = metric ? measureWorldLoss(c, out, out.loss, metric) : undefined
  return Object.freeze({
    ...out,
    sourceRevision,
    sampledAt,
    loss: Object.freeze({ ...out.loss, ...(world ? { world } : {}) }),
  })
}
/** Scale a clock or compose tracks with a piecewise-linear seconds map, preserving every marker crossing. */
function retime(c: MotionClip, scale: number): MotionClip
function retime(
  c: MotionClip,
  map: Curve,
): MotionClip & { markerSources: Readonly<Record<string, string>> }
function retime(c: MotionClip, map: number | Curve) {
  if (typeof map === 'number')
    return define(
      c.duration * map,
      channels(c, (k) => curve.remap(k, 0, map)),
      c.markers.map((m) => ({ ...m, at: m.at * map })),
    )
  if (
    map.mode !== 'linear' ||
    map.axis !== 's' ||
    map.unit !== 's' ||
    map.keys[0].x !== 0 ||
    map.keys.length < 2 ||
    map.keys.some((k) => k.y < 0 || k.y > c.duration)
  )
    throw RangeError('motion.timeMap')
  const duration = map.keys.at(-1)!.x
  const spans = time.remap(map, 0, duration).spans
  const preimage = (s: CurveSpan, value: number) =>
    value === s.to ? s.end : s.start + ((value - s.from) / (s.to - s.from)) * (s.end - s.start)
  const keys = channels(c, (k) => {
    const points = new Map(map.keys.map((v) => [v.x, v.y]))
    for (const span of spans) {
      if (k.mode === 'step' && span.to < span.from) throw RangeError('motion.stepReverse')
      for (const key of k.keys)
        if (key.x > Math.min(span.from, span.to) && key.x < Math.max(span.from, span.to)) {
          points.set(preimage(span, key.x), key.x)
        }
    }
    return curve.keyframes(
      [...points]
        .sort(([x], [y]) => x - y)
        .map(([x, t]) => {
          const slope = (side: 'left' | 'right') => {
            const v = curve.derivative(map, x, side)
            return v * curve.derivative(k, t, v < 0 ? (side === 'left' ? 'right' : 'left') : side)
          }
          return {
            x,
            y: curve.sample(k, t),
            ...(k.mode === 'hermite' ? { inSlope: slope('left'), outSlope: slope('right') } : {}),
            ...(k.keys.some((key) => key.x === t && key.locked) ? { locked: true } : {}),
          }
        }),
      's',
      k.unit,
      k.mode,
    )
  })
  const markers: MotionMarker[] = [],
    sources = new Map<string, string>(),
    reserved = new Set(c.markers.map((m) => m.id))
  function add(id: string, at: number) {
    let key = id,
      n = 1
    if (sources.has(id))
      do {
        key = id + '@' + ++n
      } while (sources.has(key) || reserved.has(key))
    sources.set(key, id)
    markers.push({ id: key, at })
  }
  for (const m of c.markers) if (m.at === map.keys[0].y) add(m.id, 0)
  for (const s of spans)
    for (const m of c.markers) if (time.window(s.from, s.to, m.at)) add(m.id, preimage(s, m.at))
  return Object.freeze({
    ...define(duration, keys, markers),
    markerSources: Object.freeze(Object.fromEntries(sources)),
  })
}
export type MotionKey = CurveKey & Readonly<{ ease?: 'linear' | 'smooth' | 'step' }>
export type EventPayload = Readonly<Record<string, string | number | boolean | null>>
export type MarkerRule = Readonly<{ marker: MotionMarker; payload: EventPayload }>
export type MotionCandidate = MotionMarker & Readonly<{ payload: EventPayload }>
/** Declare a scalar key with an optional easing rule for the outgoing span. */
function keyframe(x: number, y: number, ease?: MotionKey['ease']): MotionKey {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    (ease !== undefined && !['linear', 'smooth', 'step'].includes(ease))
  )
    throw RangeError('motion.keyframe')
  return { x, y, ...(ease !== undefined ? { ease } : {}) }
}
/** Resolve smooth and linear outgoing easing into independent Hermite tangents. Step tracks must be homogeneous. */
function track(keys: readonly MotionKey[], axis = 's', unit = 'ratio', mode?: Curve['mode']) {
  if (!keys.some((k) => k.ease !== undefined)) return curve.keyframes(keys, axis, unit, mode)
  if (
    mode !== undefined ||
    keys.some(
      (k) =>
        k.inSlope !== undefined ||
        k.outSlope !== undefined ||
        (k.ease !== undefined && !['linear', 'smooth', 'step'].includes(k.ease)),
    )
  )
    throw RangeError('motion.ease')
  const plain = keys.map(({ x, y, locked }) => ({ x, y, ...(locked ? { locked: true } : {}) }))
  const spans = keys.slice(0, -1)
  if (spans.some((k) => k.ease === 'step')) {
    if (!spans.every((k) => k.ease === 'step')) throw RangeError('motion.mixedStep')
    return curve.step(plain, axis, unit)
  }
  const slope = (i: number) =>
    i < 0 || i >= spans.length || keys[i].ease === 'smooth'
      ? 0
      : (keys[i + 1].y - keys[i].y) / (keys[i + 1].x - keys[i].x)
  return curve.hermite(
    plain.map((k, i) => ({ ...k, inSlope: slope(i - 1), outSlope: slope(i) })),
    axis,
    unit,
  )
}
/** Declare a plain payload rule, or query crossing candidates in directed order without executing any effects. */
function event(marker: MotionMarker, payload: EventPayload): MarkerRule
function event(c: MotionClip, a: number, b: number): MotionMarker[]
function event(c: MotionClip, a: number, b: number, rules: readonly MarkerRule[]): MotionCandidate[]
function event(
  c: MotionClip | MotionMarker,
  a: number | EventPayload,
  b?: number,
  rules?: readonly MarkerRule[],
): MarkerRule | MotionMarker[] | MotionCandidate[] {
  if ('id' in c && typeof a !== 'number') {
    if (
      !c.id ||
      c.at < 0 ||
      !Number.isFinite(c.at) ||
      !a ||
      Object.getPrototypeOf(a) !== Object.prototype ||
      Object.values(a).some(
        (v) => !(v === null || typeof v === 'boolean' || typeof v === 'string' || Number.isFinite(v)),
      )
    )
      throw RangeError('motion.rule')
    return Object.freeze({ marker: Object.freeze({ ...c }), payload: Object.freeze({ ...a }) })
  }
  if (
    !('markers' in c) ||
    typeof a !== 'number' ||
    b === undefined ||
    !Number.isFinite(a) ||
    !Number.isFinite(b)
  )
    throw RangeError('motion.window')
  const hits = c.markers
    .filter((m) => time.window(a, b, m.at))
    .sort((x, y) => (a < b ? x.at - y.at : y.at - x.at))
  if (!rules) return hits
  const byId = new Map<string, EventPayload>()
  for (const { marker, payload } of rules) {
    if (byId.has(marker.id) || !c.markers.some((m) => m.id === marker.id && m.at === marker.at))
      throw RangeError('motion.rule')
    byId.set(marker.id, event(marker, payload).payload)
  }
  return hits.filter((m) => byId.has(m.id)).map((m) => Object.freeze({ ...m, payload: byId.get(m.id)! }))
}
export const clip = {
  /** Validate finite tracks, a positive duration and distinct in-range marker IDs. */
  define,
  /** Create a keyed scalar channel with a declared unit. */
  track,
  /** Associate a curve with a stable channel name. */
  channel: (name: string, k: Curve) => {
    if (!name || k.axis !== 's') throw RangeError('motion.channel')
    return { [name]: k }
  },
  /** Declare easing on the outgoing interval of a key. */
  keyframe,
  /** Capture an event name and its time in seconds. */
  marker: (id: string, at: number) => {
    if (!id || !Number.isFinite(at) || at < 0) throw RangeError('motion.marker')
    return { id, at }
  },
  /** Associate plain payloads with named markers or enumerate candidates crossed in traversal order. */
  event,
  /** Evaluate every scalar channel without advancing the event cursor. */
  sample,

  /** Clip all tracks to an interval and rebase boundary values, tangents and retained markers. */
  trim,
  /** Divide a clip, assigning the boundary marker to the earlier interval only. */
  split(c: MotionClip, at: number) {
    const l = trim(c, 0, at),
      r = trim(c, at, c.duration)
    return [
      l,
      define(
        r.duration,
        r.channels,
        r.markers.filter((m) => m.at !== 0),
      ),
    ] as const
  },

  /** Append clips that match channel names, units, modes and seam values. */
  concat,

  /** Combine disjoint channels of two clips with equal duration. */
  merge,
  /** Reduce linear curves while protecting contact values at markers. */
  reduceKeys,

  /** Decode the selected codec before testing track error and optional rigid-skeleton world bounds. */
  compress,
  /** Validate versioned marker, unit, slope and key tuples before reconstructing the clip. */
  decompress,
  /** Sample a new linear track retaining clip endpoints and marker times. */
  resample,

  /** Bake to explicit sample times, retaining the source revision and optional world-space loss. */
  bake,
  /** Reverse continuous channel directions and reflect marker times. */
  reverse: (c: MotionClip) =>
    define(
      c.duration,
      channels(c, (k) => curve.remap(curve.reverse(k), c.duration - k.keys.at(-1)!.x - k.keys[0].x, 1)),
      c.markers.map((m) => ({ ...m, at: c.duration - m.at })),
    ),
  /** Retime tracks and events, splitting nonmonotone linear time maps into directed intervals. */
  retime,
  /** Select a subset of named channels while retaining the marker timeline. */
  extract: (c: MotionClip, names: readonly string[]) => {
    const selected = new Set(names)
    if (selected.size !== names.length || names.some((k) => !Object.hasOwn(c.channels, k)))
      throw RangeError('motion.channel')
    return define(
      c.duration,
      Object.fromEntries(Object.entries(c.channels).filter(([k]) => selected.has(k))),
      c.markers,
    )
  },
  /** Rename paired channels and marker meanings through injective correspondences. */
  mirror(c: MotionClip, swap: Record<string, string>, markerSwap: Record<string, string> = swap) {
    const names = Object.keys(c.channels).map((k) => (Object.hasOwn(swap, k) ? swap[k] : k))
    if (new Set(names).size !== names.length) throw RangeError('motion.duplicate')
    return define(
      c.duration,
      Object.fromEntries(Object.values(c.channels).map((k, i) => [names[i], k])),
      c.markers.map((m) => ({ ...m, id: Object.hasOwn(markerSwap, m.id) ? markerSwap[m.id] : m.id })),
    )
  },
  /** Recheck duration, channel and marker consistency. */
  validate: (c: MotionClip) => define(c.duration, c.channels, c.markers),
}
/** Reduce an offset and initial velocity to zero with a cubic transition. */
function inertialize(t: number, duration: number, offset: number, speed = 0) {
  if (!Number.isFinite(offset) || !Number.isFinite(speed)) throw RangeError('motion.offset')
  const u = time.clamp(time.normalize(t, 0, duration), 0, 1)
  return {
    offset: offset * (1 - u) ** 2 * (1 + 2 * u) + speed * duration * u * (1 - u) ** 2,
    velocity: (6 * offset * u * (u - 1)) / duration + speed * (1 - u) * (1 - 3 * u),
  }
}
type XY = readonly [number, number]
/** Return barycentric weights inside a nondegenerate triangle. */
function blendSpace2D([x, y]: XY, a: XY, b: XY, c: XY, outside: 'reject' | 'project' = 'reject') {
  if (![x, y, ...a, ...b, ...c].every(Number.isFinite) || !['reject', 'project'].includes(outside))
    throw RangeError('motion.point')
  const cell = [a, b, c]
  try {
    return blendSpaceND([cell], [x, y]).weights
  } catch (error) {
    if (outside !== 'project' || !(error instanceof RangeError && error.message === 'motion.outside'))
      throw error
  }
  let min = Infinity,
    weights: number[] = []
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3,
      p = cell[i],
      q = cell[j],
      dx = q[0] - p[0],
      dy = q[1] - p[1]
    const u = time.clamp(((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy), 0, 1)
    const distance = Math.hypot(x - p[0] - u * dx, y - p[1] - u * dy)
    if (distance < min) {
      min = distance
      weights = [0, 0, 0]
      weights[i] = 1 - u
      weights[j] = u
    }
  }
  return weights
}
type Simplex = readonly (readonly number[])[]
/** Solve barycentric coordinates in a non-degenerate simplex. The first containing cell owns a shared face. */
function blendSpaceND(cells: readonly Simplex[], point: readonly number[]) {
  const n = point.length
  if (!n || n > 8 || !point.every(Number.isFinite)) throw RangeError('motion.dimension')
  let result: { cell: number; weights: number[] } | undefined
  for (const [cell, v] of cells.entries()) {
    if (v.length !== n + 1 || v.some((row) => row.length !== n || !row.every(Number.isFinite)))
      throw RangeError('motion.dimension')
    const a = point.map((x, i) => [...v.slice(1).map((row) => row[i] - v[0][i]), x - v[0][i]])
    const scale = Math.max(...a.flatMap((row) => row.slice(0, n).map(Math.abs)))
    for (let k = 0; k < n; k++) {
      let pivot = k
      for (let r = k + 1; r < n; r++) if (Math.abs(a[r][k]) > Math.abs(a[pivot][k])) pivot = r
      if (Math.abs(a[pivot][k]) <= scale * 1e-12) throw RangeError('motion.degenerate')
      const swap = a[pivot]
      a[pivot] = a[k]
      a[k] = swap
      const d = a[k][k]
      for (let j = k; j <= n; j++) a[k][j] /= d
      for (let i = 0; i < n; i++)
        if (i !== k) {
          const m = a[i][k]
          for (let j = k; j <= n; j++) a[i][j] -= m * a[k][j]
        }
    }
    const w = a.map((row) => row[n])
    w.unshift(1 - w.reduce((x, y) => x + y, 0))
    if (!result && w.every((x) => x >= -1e-10 && x <= 1 + 1e-10)) {
      const sum = w.reduce((s, x) => s + Math.max(0, x), 0)
      result = { cell, weights: w.map((x) => Math.max(0, x) / sum) }
    }
  }
  if (!result) throw RangeError('motion.outside')
  return result
}
/** Align time inside corresponding ordered marker pairs. */
function alignMarkers(t: number, leader: MotionClip, follower: MotionClip) {
  return time.synchronize(t, leader, follower)
}
/** Interpolate complete poses or overwrite only supplied masked components. */
function override(weight: number, replacement: LocalPose, base: LocalPose): LocalPose
function override(mask: Mask, patch: PosePatch, base: LocalPose): LocalPose
function override(a: number | Mask, b: LocalPose | PosePatch, base: LocalPose) {
  if (typeof a === 'number' && b.kind === 'local') return pose.mix(a, b, base)
  if (typeof a !== 'number' && b.kind === 'patch') return pose.layer(a, b, 1, base)
  throw RangeError('motion.override')
}
/** Choose a named clip or return the selected branch without evaluating either one. */
function select(clips: Record<string, MotionClip>, id: string): MotionClip
function select(condition: boolean, a: MotionClip, b: MotionClip): MotionClip
function select(x: boolean | Record<string, MotionClip>, y: string | MotionClip, z?: MotionClip) {
  if (typeof x === 'boolean' && typeof y !== 'string' && z) return x ? y : z
  if (typeof x !== 'boolean' && typeof y === 'string' && Object.hasOwn(x, y)) return x[y]
  throw RangeError('motion.clip')
}
/** Share a leader's marker phase among followers. Missing anchors need explicit phase fallback. */
function synchronize(t: number, a: number, b: number, x: number, y: number): number
function synchronize(
  t: number,
  leader: MotionClip,
  followers: readonly MotionClip[],
  missing?: 'reject' | 'phase',
): readonly number[]
function synchronize(
  t: number,
  a: number | MotionClip,
  b: number | readonly MotionClip[],
  x?: number | 'reject' | 'phase',
  y?: number,
) {
  if (typeof a === 'number' && typeof b === 'number' && typeof x === 'number' && y !== undefined)
    return time.synchronize(t, a, b, x, y)
  if (
    typeof a === 'number' ||
    typeof b === 'number' ||
    !b.length ||
    t < 0 ||
    t > a.duration ||
    !Number.isFinite(t) ||
    (x !== undefined && x !== 'phase' && x !== 'reject')
  )
    throw RangeError('motion.sync')
  return Object.freeze(b.map((other) => time.synchronize(t, a, other, x)))
}
const playback = createPlayback(clip, inertialize)
export const animation = {
  /** Combine local poses on a common skeleton using normalized weights. */
  blend: pose.blend,
  /** Mix compatible poses or begin a timed transition between clips with matching channels. */
  crossfade: playback.crossfade,
  /** Mix explicit components of a patch through a joint mask. */
  layer: pose.layer,
  /** Accumulate a weighted delta relative to the current pose. */
  additive: pose.add,
  /** Apply a complete pose or override a masked patch at full strength. */
  override,

  /** Fade an initial value and velocity offset to zero over a positive span. */
  inertialize,

  /** Compute barycentric weights or explicitly project an outside point onto its nearest edge. */
  blendSpace2D,

  /** Match the phase between two ordered pairs of named anchors. */
  alignMarkers,
  /** Map a time from the leader segment onto a follower segment. */
  synchronize,
  /** Append clips or retime each span, keeping a shared seam marker on the outgoing leg. */
  sequence: playback.sequence,
  /** Combine disjoint named tracks of equal duration. */
  parallel: merge,
  /** Select the first containing simplex in one to eight dimensions and reject degenerate cells. */
  blendSpaceND,
  /** Evaluate a weight, select a conditional fade or advance, interrupt and restore a timed transition. */
  transition: playback.transition,
  /** Interpolate a clamped weight between ordered coordinates. */
  blendSpace1D: (x: number, l: number, r: number) => time.clamp(time.normalize(x, l, r), 0, 1),
  /** Select a clip by explicit key or choose between two branches without evaluating samples. */
  select,
}
export type StitchPolicy = Readonly<{ duration: number; align?: readonly string[] }>
/** Match endpoint values and velocities with an exact cubic decay on the incoming clip. */
function stitch(a: MotionClip, b: MotionClip, policy?: StitchPolicy) {
  if (!policy) return concat(a, b)
  const { duration: d, align = [] } = policy
  if (
    !(d > 0 && d <= b.duration) ||
    new Set(align).size !== align.length ||
    align.some((key) => !Object.hasOwn(a.channels, key)) ||
    Object.keys(a.channels).length !== Object.keys(b.channels).length
  )
    throw RangeError('motion.stitch')
  const padded = trim(a, 0, a.duration),
    right = trim(b, 0, b.duration)
  const tracks = channels(padded, (k, id) => {
    const next = right.channels[id]
    if (!next || next.unit !== k.unit || next.mode === 'step' || k.mode === 'step')
      throw RangeError('motion.seam')
    const prev = curve.sample(k, a.duration),
      bias = prev - curve.sample(next, 0),
      shift = align.includes(id) ? bias : 0
    if (next.keys[0].locked && bias !== 0) throw RangeError('motion.locked')
    const speed = curve.derivative(k, a.duration, 'left') - curve.derivative(next, 0)
    const knots = [...new Set([d, ...next.keys.map((q) => q.x)])].sort((x, y) => x - y)
    const keys = k.keys.map((q) => ({
      ...q,
      inSlope: curve.derivative(k, q.x, 'left'),
      outSlope: curve.derivative(k, q.x),
    }))
    keys[keys.length - 1].outSlope = curve.derivative(k, a.duration, 'left')
    for (const t of knots.slice(1)) {
      const decay = inertialize(t, d, bias - shift, speed)
      const locked = next.keys.some((key) => key.x === t && key.locked)
      if (locked && decay.offset + shift !== 0) throw RangeError('motion.locked')
      keys.push({
        x: a.duration + t,
        y: curve.sample(next, t) + decay.offset + shift,
        inSlope: curve.derivative(next, t, 'left') + decay.velocity,
        outSlope: curve.derivative(next, t) + decay.velocity,
        ...(locked ? { locked: true } : {}),
      })
    }
    return curve.hermite(keys, k.axis, k.unit)
  })
  const seam = new Set(a.markers.filter((m) => m.at === a.duration).map((m) => m.id))
  return define(a.duration + b.duration, tracks, [
    ...a.markers,
    ...b.markers
      .filter((m) => m.at !== 0 || !seam.has(m.id))
      .map((m) => ({ ...m, at: m.at + a.duration })),
  ])
}
export const motion = {
  /** Compute the motion relative to the starting frame. */
  delta: travel.delta,
  /** Separate planar travel from residual height, tilt and scale relative to clip start. */
  extractRoot: travel.extractRoot,
  /** Remove the complete extracted component from its matching source transform. */
  removeRoot: travel.removeRoot,
  /** Compose raw maps or consume a newer approval from the designated placement owner. */
  applyRoot: travel.applyRoot,
  /** Compose consecutive requests in traversal order, inverting reverse segments. */
  accumulate: travel.accumulate,
  /** Rebase a sample on the rigid transform taking one landmark to another. */
  align: travel.align,
  /** Correct the predicted world endpoint over the remaining time before collision. */
  warp: travel.warp,
  /** Project a request onto a nonzero path tangent or the plane orthogonal to a nonzero normal. */
  project: trajectory.project,
  /** Scale horizontal stride and resolve locked limbs through two-link reach constraints. */
  strideWarp: travel.strideWarp,
  /** Rotate a direction or correct a joint mask in parent-relative coordinates. */
  orientationWarp: travel.orientationWarp,
  /** Invert distance on a monotone branch with explicit plateau handling. */
  distanceMatch: travel.distanceMatch,
  /** Divide by observed speed or hold the clock when motion stops. */
  speedMatch: travel.speedMatch,
  /** Join at an exact seam or decay a value and velocity mismatch with one marker owner. */
  stitch,
}
