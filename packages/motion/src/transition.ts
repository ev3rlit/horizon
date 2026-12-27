/** Serializable clip transitions with a single marker owner. @module */
import { pose, type LocalPose } from '@everlight/pose'
import { curve, type Curve } from 'everlight-engine/curves'
import type { MotionClip, MotionMarker, clip } from './index.js'

type Values = Readonly<Record<string, number>>
type Owner = 'from' | 'to'
export type TransitionOptions = Readonly<{
  start?: number
  handoff?: number
  policy?: 'replace' | 'reject'
  sync?: readonly string[]
  easing?: 'smooth' | 'linear' | Curve
}>
export type TransitionState = Readonly<
  Required<TransitionOptions> & {
    from: MotionClip
    to: MotionClip
    duration: number
    at: number
    fromStart: number
    interrupted?: Readonly<{ at: number; offset: Values; speed: Values; consumed: readonly string[] }>
  }
>
export type TransitionAction =
  | Readonly<{ kind: 'advance' | 'sample' | 'seek'; at: number }>
  | Readonly<{ kind: 'restore' }>
  | Readonly<{ kind: 'interrupt'; at: number; to: MotionClip; duration: number; condition?: boolean }>
export type TransitionFrame = Readonly<{
  state: TransitionState
  value: Values
  velocity: Values
  weight: number
  active: boolean
  owner: Owner
  events: readonly (MotionMarker & { readonly owner: Owner })[]
}>

function valid(ok: unknown): asserts ok {
  if (!ok) throw RangeError('motion.transition')
}
// Ordered Bézier control values ensure a monotone Hermite fade without sample-dependent tests.
function weightCurve(source: Curve, duration: number) {
  const { keys, axis, unit, mode } = source
  valid(axis === 's' && unit === 'ratio' && mode !== 'step')
  valid(keys[0]?.x === 0 && keys[0].y === 0 && keys.at(-1)?.x === duration && keys.at(-1)?.y === 1)
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1],
      b = keys[i],
      dt = (b.x - a.x) / 3
    const left = mode === 'hermite' ? dt * (a.outSlope ?? 0) : 0
    const right = mode === 'hermite' ? dt * (b.inSlope ?? 0) : 0
    valid(left >= 0 && right >= 0 && left + right <= b.y - a.y)
  }
  return curve.keyframes(keys, axis, unit, mode)
}
function record(keys: string[], fn: (id: string) => number): Values {
  return Object.freeze(
    Object.fromEntries(
      keys.map((id) => {
        const x = fn(id)
        valid(Number.isFinite(x))
        return [id, x]
      }),
    ),
  )
}
function ownerAt(state: TransitionState, at: number): Owner {
  return at < state.start + state.duration * state.handoff ? 'from' : 'to'
}
// Choose one owner per occurrence before splitting the traversal into intervals.
function occurrences(s: TransitionState) {
  const used = new Set([...(s.interrupted?.consumed ?? []), ...s.sync])
  const events: (MotionMarker & { readonly owner: Owner })[] = []
  for (const owner of ['from', 'to'] as const) {
    const start = owner === 'from' ? s.fromStart : s.start
    for (const { id, at: local } of s[owner].markers) {
      const at = start + local
      if (at < s.start || ownerAt(s, at) !== owner || used.has(id)) continue
      events.push(Object.freeze({ id, at, owner }))
      used.add(id)
    }
  }
  return events.sort((a, b) => a.at - b.at)
}

/** Bind the clip validators and cubic offset evaluator once, outside the serializable state. */
export function createPlayback(
  ops: Pick<typeof clip, 'validate' | 'retime' | 'concat'>,
  decay: (
    t: number,
    duration: number,
    offset: number,
    speed?: number,
  ) => { offset: number; velocity: number },
) {
  function begin(
    duration: number,
    a: MotionClip,
    b: MotionClip,
    options: TransitionOptions = {},
  ): TransitionState {
    const { start = 0, handoff = 0.5, policy = 'replace', sync = [], easing = 'smooth' } = options
    valid(
      Number.isFinite(start) &&
        duration >= 0 &&
        Number.isFinite(start + duration) &&
        handoff >= 0 &&
        handoff <= 1,
    )
    valid(
      (policy === 'replace' || policy === 'reject') &&
        (easing === 'smooth' || easing === 'linear' || typeof easing === 'object'),
    )
    valid(Array.isArray(sync) && sync.every((id) => typeof id === 'string' && id.length > 0))
    const from = ops.validate(a),
      to = ops.validate(b)
    valid(
      Object.keys(from.channels).length === Object.keys(to.channels).length &&
        Object.entries(from.channels).every(
          ([id, c]) => Object.hasOwn(to.channels, id) && to.channels[id].unit === c.unit,
        ),
    )
    return Object.freeze({
      from,
      to,
      start,
      fromStart: start,
      at: start,
      duration,
      handoff,
      policy,
      sync: Object.freeze([...sync]),
      easing: typeof easing === 'object' ? weightCurve(easing, duration) : easing,
    })
  }
  /** Interpolate two local poses or start a timed transition on compatible named scalar channels. */
  function crossfade(weight: number, target: LocalPose, base: LocalPose): LocalPose
  function crossfade(
    duration: number,
    from: MotionClip,
    to: MotionClip,
    options?: TransitionOptions,
  ): TransitionState
  function crossfade(
    n: number,
    a: LocalPose | MotionClip,
    b: LocalPose | MotionClip,
    o?: TransitionOptions,
  ) {
    if ('kind' in a && 'kind' in b) return pose.mix(n, a, b)
    valid('channels' in a && 'channels' in b)
    return begin(n, a, b, o)
  }

  function frame(
    s: TransitionState,
    at: number,
    events: TransitionFrame['events'] = [],
  ): TransitionFrame {
    valid(Number.isFinite(at) && at >= s.start)
    const t = at - s.start,
      d = s.duration,
      active = t < d
    const linear = s.easing === 'linear' && !s.interrupted
    const w = !active
      ? { offset: 0, velocity: 0 }
      : typeof s.easing === 'object'
        ? { offset: 1 - curve.sample(s.easing, t), velocity: -curve.derivative(s.easing, t) }
        : linear
          ? { offset: 1 - t / d, velocity: -1 / d }
          : decay(t, d, 1)
    const entries = Object.entries(s.to.channels).map(([id, next]) => {
      const y = curve.sample(next, t),
        v = curve.derivative(next, t)
      if (!active) return [id, y, v] as const
      if (s.interrupted) {
        const delta = decay(t, d, s.interrupted.offset[id], s.interrupted.speed[id])
        return [id, y + delta.offset, v + delta.velocity] as const
      }
      const c = s.from.channels[id],
        x = at - s.fromStart,
        bias = curve.sample(c, x) - y
      return [
        id,
        y + w.offset * bias,
        v + w.offset * (curve.derivative(c, x) - v) + w.velocity * bias,
      ] as const
    })
    valid(entries.every(([, y, v]) => Number.isFinite(y) && Number.isFinite(v)))
    return Object.freeze({
      state: s,
      active,
      weight: 1 - w.offset,
      owner: ownerAt(s, at),
      value: Object.freeze(Object.fromEntries(entries.map(([id, y]) => [id, y]))),
      velocity: Object.freeze(Object.fromEntries(entries.map(([id, , v]) => [id, v]))),
      events: Object.freeze(events),
    })
  }
  function restore(s: TransitionState) {
    const rebuilt = begin(s.duration, s.from, s.to, s),
      i = s.interrupted
    valid(Number.isFinite(s.fromStart) && s.fromStart <= s.start)
    if (!i) {
      valid(s.fromStart === s.start)
      return frame(Object.freeze({ ...rebuilt, at: s.at }), s.at)
    }
    valid(
      i.at === s.start &&
        Array.isArray(i.consumed) &&
        i.consumed.every((id) => typeof id === 'string' && id.length > 0),
    )
    const keys = Object.keys(s.to.channels)
    const interrupted = Object.freeze({
      at: i.at,
      offset: record(keys, (id) => i.offset[id]),
      speed: record(keys, (id) => i.speed[id]),
      consumed: Object.freeze([...i.consumed]),
    })
    return frame(Object.freeze({ ...rebuilt, at: s.at, fromStart: s.fromStart, interrupted }), s.at)
  }
  /** Evaluate a scalar weight, choose a conditional fade, or step a snapshot with explicit interruption policy. */
  function transition(t: number, duration: number): number
  function transition(
    condition: boolean,
    spec: (TransitionOptions & { duration: number }) | Curve,
    a: MotionClip,
    b: MotionClip,
  ): TransitionState
  function transition(state: TransitionState, action: TransitionAction): TransitionFrame
  function transition(
    s: number | boolean | TransitionState,
    action: number | TransitionAction | (TransitionOptions & { duration: number }) | Curve,
    a?: MotionClip,
    b?: MotionClip,
  ) {
    if (typeof s === 'number' && typeof action === 'number') return 1 - decay(s, action, 1).offset
    valid(typeof action === 'object')
    if (typeof s === 'boolean') {
      valid(!('kind' in action) && a && b)
      const spec = 'keys' in action ? { duration: action.keys.at(-1)?.x ?? NaN, easing: action } : action
      const selected = begin(spec.duration, a, b, spec)
      return s ? selected : begin(0, a, a, { ...spec, easing: 'smooth' })
    }
    valid(typeof s === 'object' && 'kind' in action)
    if (action.kind === 'restore') return restore(s)
    const at = action.at
    if (action.kind === 'sample') return frame(s, at)
    if (action.kind === 'seek') return frame(Object.freeze({ ...s, at }), at)
    valid(action.kind === 'advance' || action.kind === 'interrupt')
    const all = occurrences(s)
    const events =
      at >= s.at
        ? all.filter((m) => m.at > s.at && m.at <= at)
        : all.filter((m) => m.at >= at && m.at < s.at).reverse()
    const current = frame(Object.freeze({ ...s, at }), at, events)
    if (action.kind !== 'interrupt' || action.condition === false) return current
    valid(!current.active || s.policy === 'replace')
    const next = begin(action.duration, s[current.owner], action.to, {
      ...s,
      start: at,
      easing: 'smooth',
    })
    const keys = Object.keys(next.to.channels)
    const interrupted = Object.freeze({
      at,
      offset: record(keys, (id) => current.value[id] - curve.sample(next.to.channels[id], 0)),
      speed: record(keys, (id) => current.velocity[id] - curve.derivative(next.to.channels[id], 0)),
      consumed: Object.freeze(
        current.active
          ? [...(s.interrupted?.consumed ?? []), ...all.filter((m) => m.at <= at).map((m) => m.id)]
          : [],
      ),
    })
    return frame(
      Object.freeze({
        ...next,
        fromStart: current.owner === 'from' ? s.fromStart : s.start,
        interrupted,
      }),
      at,
      events,
    )
  }
  /** Concatenate compatible clips, optionally retiming spans and assigning shared seam markers to the outgoing leg. */
  function sequence(a: MotionClip, b: MotionClip): MotionClip
  function sequence(spans: readonly number[], motions: readonly MotionClip[]): MotionClip
  function sequence(a: MotionClip | readonly number[], b: MotionClip | readonly MotionClip[]) {
    if ('channels' in a && 'channels' in b) return ops.concat(a, b)
    valid(Array.isArray(a) && Array.isArray(b) && a.length && a.length === b.length)
    const legs = (b as readonly MotionClip[]).map((c, i) => ops.retime(c, a[i] / c.duration))
    return legs.reduce((left, right) => {
      const seam = new Set(left.markers.filter((m) => m.at === left.duration).map((m) => m.id))
      return ops.concat(left, {
        ...right,
        markers: right.markers.filter((m) => m.at !== 0 || !seam.has(m.id)),
      })
    })
  }
  return { crossfade, transition, sequence }
}
