/** Per-axis drive ownership and bounded angular motors. @module */
import { dynamics, type Load } from '@everlight/dynamics'
import type { Vec3 } from 'everlight-engine/spatial'
import { articulated, recovery, type Mechanism } from './articulated.js'
export type {
  Mechanism,
  Hinge,
  JointState,
  JointGoal,
  Recovery,
  RecoveryInput,
  Phase,
} from './articulated.js'
export type Drive = Readonly<{ axis: string; owner: 'pose' | 'motor' | 'passive' }>
/** Compute a bounded angular command and report the rejected torque. */
function pd(error: number, rate: number, kp: number, kd: number, limit: number) {
  if (![error, rate, kp, kd, limit].every(Number.isFinite) || Math.min(kp, kd, limit) < 0)
    throw RangeError('control.pd')
  const demand = kp * error + kd * rate
  if (!Number.isFinite(demand)) throw RangeError('control.overflow')
  const torque = Math.max(-limit, Math.min(limit, demand))
  return { torque, saturation: demand - torque }
}
/** Integrate the error unless saturation would wind the controller up. */
function pid(
  error: number,
  rate: number,
  integral: number,
  h: number,
  kp: number,
  kd: number,
  ki: number,
  limit: number,
) {
  if (!(kp >= 0 && ki >= 0 && h > 0 && [h, kp, ki, integral].every(Number.isFinite)))
    throw RangeError('control.pid')
  const next = integral + h * error
  const result = pd(kp * error + ki * next, rate, 1, kd, limit)
  return { ...result, integral: result.saturation * error > 0 ? integral : next }
}
/** Assign exactly one drive owner to each named axis. */
function define(drives: readonly Drive[]) {
  const seen = new Set<string>()
  return drives.map((d) => {
    if (!d.axis || seen.has(d.axis) || !['pose', 'motor', 'passive'].includes(d.owner))
      throw RangeError('control.ownership')
    seen.add(d.axis)
    return { ...d }
  })
}
/** Switch existing axes to new owners without adding axes. */
function recover(current: readonly Drive[], changes: readonly Drive[]) {
  const replace = new Map(define(changes).map((d) => [d.axis, d]))
  const next = define(current).map((d) => {
    const v = replace.get(d.axis)
    replace.delete(d.axis)
    return v ?? d
  })
  if (replace.size) throw RangeError('control.axis')
  return next
}
/** Integrate an angular velocity from torque and principal inertia. */
function track(load: Load<'Nm'>, inertia: Vec3, velocity: Vec3, dt: number): Vec3 {
  if (load.unit !== 'Nm' || !(dt > 0)) throw RangeError('control.unit')
  const inverse = dynamics.inertia(inertia)
  const axis = (i: number) => velocity[i] + load.value[i] * dt * inverse[i]
  return dynamics.torque([axis(0), axis(1), axis(2)]).value
}
/** Validate nonnegative derivative gain. */
function gain(x: number) {
  if (!Number.isFinite(x) || x < 0) throw RangeError('control.gain')
  return x
}
function difference(goal: number, actual: number) {
  const value = goal - actual
  if (!Number.isFinite(value)) throw RangeError('control.nonFinite')
  return value
}
export const controller = {
  /** Step a coupled hinge tree with one bounded motor per driven axis. Pose-owned angles remain prescribed. */
  step: (model: Mechanism, dt: number, substeps = 1) => articulated(model, dt, substeps, pid),
  /** Advance fall recovery after the prescribed number of stable support ticks. */
  recovery,
  pd,

  pid,
  /** Replace a subset of axis owners in one validated operation. */
  recover,

  track,
  /** Validate nonnegative proportional gain. */
  stiffness: gain,

  damping: gain,
  /** Validate a finite actuator limit. */
  maxForce: gain,
  /** Return the shortest signed angular error in radians. */
  targetPose: (goal: number, q: number) => Math.atan2(Math.sin(difference(goal, q)), Math.cos(goal - q)),
  /** Subtract measured velocity from desired velocity. */
  targetVelocity: difference,
  /** Apply bounded feedback toward upright rest. */
  balance: (lean: number, rate: number, k: number, c: number, limit: number) =>
    pd(-lean, -rate, k, c, limit),
}
export const ragdoll = {
  define,

  activate: recover,
  /** Create three passive angular axes per joint. */
  fromSkeleton: (s: { keys: readonly string[] }) =>
    define(
      s.keys.flatMap((k) =>
        ['x', 'y', 'z'].map((ax) => ({ axis: k + '.' + ax, owner: 'passive' as const })),
      ),
    ),
  /** Declare a capsule length and radius in metres. */
  collider: (radius: number, length: number) => ({ radius: gain(radius), length: gain(length) }),
  /** Specify the allowed angular interval of a driven axis. */
  joint: (axis: string, min: number, max: number) => {
    if (!axis || !(min <= max) || ![min, max].every(Number.isFinite)) throw RangeError('control.joint')
    return { axis, min, max }
  },
}
export const physics = {
  /** Interpolate a scalar coordinate from animation to physics with a unit weight. */
  blendPose: (pose: number, physical: number, w: number) => {
    if (!(w >= 0 && w <= 1)) throw RangeError('control.blend')
    return pose + (physical - pose) * w
  },
}
