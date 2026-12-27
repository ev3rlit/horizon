/** Periodic stance and swing for arbitrary limb sets. @module */
import { time } from 'everlight-engine/time'
import { trajectory, xyz } from '@everlight/trajectory'
import { contact, type Lock, type Platform } from '@everlight/contact'
import type { Vec3 } from 'everlight-engine/spatial'
export type Limb = Readonly<{ key: string; offset: number; duty: number }>
export type Gait = Readonly<{ hz: number; limbs: readonly Limb[] }>
/** Define a phase offset and duty fraction for a named limb. */
function limb(key: string, offset: number, duty = 0.5) {
  if (!key || !(offset >= 0 && offset < 1 && duty > 0 && duty < 1)) throw RangeError('gait.limb')
  return { key, offset, duty }
}
/** Create a periodic gait with distinct limb keys and positive frequency. */
function define(hz: number, limbs: readonly Limb[]): Gait {
  if (
    !(hz > 0 && Number.isFinite(hz)) ||
    !limbs.length ||
    new Set(limbs.map((l) => l.key)).size !== limbs.length
  )
    throw RangeError('gait.invalid')
  return { hz, limbs: limbs.map((l) => limb(l.key, l.offset, l.duty)) }
}
/** Resolve the limb cycle fraction at a given time. */
function phase(g: Gait, l: Limb, t: number) {
  if (!Number.isFinite(t) || !Number.isFinite(g.hz) || g.hz <= 0) throw RangeError('gait.phase')
  return time.loop(t * g.hz + l.offset, 1)
}
/** Select planted limbs up to the exclusive lift-off boundary. */
function stance(g: Gait, t: number) {
  return g.limbs.filter((l) => phase(g, l, t) < l.duty).map((l) => l.key)
}
/** Select the complement of the stance phase. */
function swing(g: Gait, t: number) {
  return g.limbs.filter((l) => phase(g, l, t) >= l.duty).map((l) => l.key)
}
/** Ease between foot targets with a nonnegative parabolic lift. */
function footTrajectory(from: Vec3, to: Vec3, lift: number, u: number) {
  if (!Number.isFinite(u) || !Number.isFinite(lift) || lift < 0) throw RangeError('gait.arc')
  const t = time.clamp(u, 0, 1),
    w = t * t * (3 - 2 * t)
  return xyz((i) => from[i] + (to[i] - from[i]) * w + (i === 1 ? 4 * lift * t * (1 - t) : 0))
}
/** Keep planted anchors on their original support generation. */
function step(
  g: Gait,
  t: number,
  platform: Platform,
  feet: Readonly<Record<string, Vec3>>,
  previous: Readonly<Record<string, Lock>> = {},
) {
  const locks: Record<string, Lock> = Object.create(null)
  const goals: Record<string, Vec3> = Object.create(null)
  for (const key of stance(g, t)) {
    if (!Object.hasOwn(previous, key) && !Object.hasOwn(feet, key)) throw RangeError('gait.missingFoot')
    const anchor = Object.hasOwn(previous, key) ? previous[key] : contact.lock(platform, feet[key])
    locks[key] = anchor
    goals[key] = contact.project(platform, anchor)
  }
  return { locks, goals, swing: swing(g, t) }
}
/** Interpolate matching limb cycles along the shortest phase arc. */
function transition(a: Gait, b: Gait, w: number) {
  if (!(w >= 0 && w <= 1) || a.limbs.length !== b.limbs.length) throw RangeError('gait.transition')
  return define(
    w === 1 ? b.hz : a.hz + (b.hz - a.hz) * w,
    a.limbs.map((l) => {
      const r = b.limbs.find((x) => x.key === l.key)
      if (!r) throw RangeError('gait.mapping')
      if (w === 0) return l
      if (w === 1) return r
      return limb(
        l.key,
        time.loop(l.offset + w * (time.loop(r.offset - l.offset + 0.5, 1) - 0.5), 1),
        l.duty + (r.duty - l.duty) * w,
      )
    }),
  )
}
/** Convert nonnegative speed and positive stride length to cycles per second. */
function frequency(speed: number, stride: number) {
  if (!Number.isFinite(speed) || speed < 0 || !Number.isFinite(stride) || stride <= 0)
    throw RangeError('gait.frequency')
  return time.normalize(speed, 0, stride)
}
/** Approach the target heading along the shortest bounded angular change. */
function turn(heading: number, target: number, limit: number) {
  if (![heading, target, limit].every(Number.isFinite) || limit < 0) throw RangeError('gait.turn')
  return (
    heading +
    time.clamp(Math.atan2(Math.sin(target - heading), Math.cos(target - heading)), -limit, limit)
  )
}
/** Describe cyclic limb timing and transitions. */
export const gait = {
  define,
  limb,
  phase,
  stance,
  swing,
  footTrajectory,
  transition,
  /** Return the duration in seconds of one gait cycle. */
  cycle: (g: Gait) => frequency(1, g.hz),
  /** Compute distance traveled in one cycle at the given speed. */
  stride: (g: Gait, speed: number) => frequency(speed, g.hz),
  frequency,
  /** Replace the limb offset without changing its duty factor. */
  phaseOffset: (l: Limb, x: number) => limb(l.key, x, l.duty),
  /** Replace the stance fraction while preserving limb phase. */
  dutyFactor: (l: Limb, x: number) => limb(l.key, l.offset, x),
  /** Retune gait frequency to a specified speed and stride. */
  adapt: (g: Gait, speed: number, stride: number) => define(frequency(speed, stride), g.limbs),
}
/** Plan foot placement and bounded movement. */
export const locomotion = {
  step,
  /** Limit changes in desired velocity by the acceleration budget. */
  steer: trajectory.limitAcceleration,
  /** Capture a landing position in platform space. */
  land: contact.lock,
  turn,
  /** Decelerate toward zero without overshooting. */
  stop: (velocity: Vec3, max: number, dt: number) =>
    trajectory.limitAcceleration(velocity, [0, 0, 0], max, dt),
  /** Predict a ballistic position under standard gravity. */
  jump: (position: Vec3, velocity: Vec3, t: number) =>
    trajectory.predict(position, velocity, t, [0, -9.80665, 0]),
}
