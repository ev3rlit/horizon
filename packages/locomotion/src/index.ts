/** Periodic stance and swing for arbitrary limb sets. @module */
import { time } from 'everlight-engine/time'
import { trajectory, xyz } from '@everlight/trajectory'
import { contact, type Lock, type Platform } from '@everlight/contact'
import type { Vec3 } from 'everlight-engine/spatial'
import { limb, define, phase, stance, swing, type Gait, type Limb } from './gait.js'
export type { Gait, Limb } from './gait.js'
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
