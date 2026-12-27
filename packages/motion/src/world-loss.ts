/** Measure decoded joint positions and contact error using the declared skeleton and channel bindings. @module */
import type { Skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { trajectory, xyz } from '@everlight/trajectory'
import { transform, quat, type Vec3, type Mat4 } from 'everlight-engine/spatial'
import { curve } from 'everlight-engine/curves'
import type { MotionClip } from './index.js'
import type { ClipLoss } from './codec.js'

export type JointBinding = Readonly<{
  channel: string
  joint: string
  component: 'translation' | 'rotation'
  axis: Vec3
}>
export type WorldMetric = Readonly<{
  skeleton: Skeleton
  bindings: readonly JointBinding[]
  placement?: Mat4
  contacts?: readonly { marker: string; joint: string; point?: Vec3 }[]
  times?: readonly number[]
  tolerance?: Readonly<{ position: number; contact: number }>
}>
export type WorldLoss = Readonly<{
  maximum: number
  at: number
  joint: string
  contact: number
  upperBound: number
  sampledAt: readonly number[]
}>

function valid(ok: unknown): asserts ok {
  if (!ok) throw RangeError('motion.worldMetric')
}
/** Compare rigid FK samples in metres and propagate a conservative bound between samples. */
export function measureWorldLoss(
  source: MotionClip,
  out: MotionClip,
  loss: ClipLoss,
  metric: WorldMetric,
): WorldLoss {
  const {
    skeleton: s,
    bindings,
    contacts = [],
    times = [],
    tolerance,
    placement = transform.identity(),
  } = metric
  quat.fromMatrix(placement)
  const rest = pose.rest(s)
  valid(bindings.length && s.joints.every((j) => j.rest.scale.every((x) => x === 1)))
  valid(!tolerance || [tolerance.position, tolerance.contact].every((v) => Number.isFinite(v) && v >= 0))
  valid(times.every((t) => t >= 0 && t <= source.duration))
  for (const b of bindings) {
    valid(
      Object.hasOwn(s.rows, b.joint) &&
        Object.hasOwn(source.channels, b.channel) &&
        ['translation', 'rotation'].includes(b.component),
    )
    valid(b.axis.length === 3 && Math.abs(Math.hypot(...b.axis) - 1) < 1e-9)
    valid(source.channels[b.channel].unit === (b.component === 'rotation' ? 'rad' : 'm'))
  }
  for (const c of contacts)
    valid(Object.hasOwn(s.rows, c.joint) && source.markers.some((m) => m.id === c.marker))
  const samples = new Set([0, source.duration, ...times, ...source.markers.map((m) => m.at)])
  for (const c of [source, out])
    for (const track of Object.values(c.channels)) for (const k of track.keys) samples.add(k.x)
  for (const channel of Object.values(loss.channels)) samples.add(channel.at)
  const sampledAt = Object.freeze([...samples].sort((x, y) => x - y))
  function fk(c: MotionClip, t: number) {
    let l = rest
    for (const { channel, joint, component, axis } of bindings) {
      const x = curve.sample(c.channels[channel], t),
        p = pose.get(joint, l)
      l = pose.set(
        joint,
        component === 'translation'
          ? { ...p, translation: xyz((i) => p.translation[i] + x * axis[i]) }
          : { ...p, rotation: quat.multiply(p.rotation, quat.fromAxisAngle(axis, x)) },
        l,
      )
    }
    const g = pose.forward(l)
    return (joint: string, p: Vec3 = [0, 0, 0]) =>
      transform.applyPoint(placement, transform.applyPoint(pose.at(joint, g), p))
  }
  let maximum = 0,
    at = 0,
    joint = s.keys[0],
    contact = 0,
    upperBound = 0
  for (const t of sampledAt) {
    const a = fk(source, t),
      b = fk(out, t)
    for (const key of s.keys) {
      const d = trajectory.distance(a(key), b(key))
      if (d > maximum) {
        maximum = d
        at = t
        joint = key
      }
    }
    for (const c of contacts)
      if (source.markers.some((m) => m.id === c.marker && m.at === t))
        contact = Math.max(contact, trajectory.distance(a(c.joint, c.point), b(c.joint, c.point)))
  }
  // For a rigid chain, each ancestor rotation can move a child by no more than
  // its maximal link length times the accumulated angular error in radians.
  const bounds = new Map<string, { radians: number; position: number }>()
  for (const j of s.joints) {
    const parent = j.parent === null ? { radians: 0, position: 0 } : bounds.get(j.parent)!
    let length = Math.hypot(...j.rest.translation),
      radians = parent.radians,
      position = parent.position
    for (const b of bindings)
      if (b.joint === j.key) {
        const error = loss.channels[b.channel].maximum
        if (b.component === 'rotation') radians += error
        else {
          position += error
          const c = source.channels[b.channel]
          let extent = c.keys.reduce((m, k) => Math.max(m, Math.abs(k.y)), 0)
          if (c.mode === 'hermite')
            for (const seg of curve.spans(c, 0, source.duration))
              extent = Math.max(extent, Math.abs(seg.from), Math.abs(seg.to))
          length += extent
        }
      }
    position += Math.min(2, parent.radians) * length
    bounds.set(j.key, { radians, position })
    upperBound = Math.max(upperBound, position)
  }
  upperBound = Math.max(maximum, upperBound)
  valid(Number.isFinite(upperBound))
  if (tolerance && (upperBound > tolerance.position || contact > tolerance.contact))
    throw RangeError('motion.worldLoss')
  return Object.freeze({ maximum, at, joint, contact, upperBound, sampledAt })
}
