/** Deterministic motion signals, keyed pose deltas and explicit state transitions. @module */
import { waveform } from 'everlight-engine/signals'
import { curve, type Curve } from 'everlight-engine/curves'
import { quat, type Vec3, requireSpatial as check } from 'everlight-engine/spatial'
import { pose, type LocalPose, type Mask } from '@everlight/pose'

export type Spring = Readonly<{ position: number; velocity: number }>
function rotate(signal: (key: string) => number, axis: Vec3, mask: Mask, l: LocalPose) {
  const locals = Object.fromEntries(
    Object.keys(mask).map((k) => [
      k,
      { rotation: quat.multiply(pose.get(k, l).rotation, quat.fromAxisAngle(axis, signal(k))) },
    ]),
  )
  return pose.layer(mask, pose.patchOf(l.skeleton, locals), 1, l)
}
/** Apply an angular signal to masked joints around a local axis. */
function oscillate(radians: number, axis: Vec3, mask: Mask, l: LocalPose) {
  return rotate(() => radians, axis, mask, l)
}
/** Generate reproducible angular deltas from a seed, sample index and stable joint keys. */
function noise(seed: number, sample: number, amplitude: number, axis: Vec3, mask: Mask, l: LocalPose) {
  check(Number.isSafeInteger(seed) && Number.isSafeInteger(sample) && amplitude >= 0, 'motion.noise')
  const signal = (key: string) => {
    let hash = seed
    for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
    return waveform.noise(hash, sample) * amplitude
  }
  return pose.delta(l, rotate(signal, axis, mask, l))
}
/** Read the latest history value at or before a delayed time, falling back to an initial value. */
function lag<T>(
  delay: number,
  history: readonly { time: number; value: T }[],
  time: number,
  initial: T,
) {
  check(
    Number.isFinite(time) &&
      delay >= 0 &&
      Number.isFinite(delay) &&
      history.every((x, i) => Number.isFinite(x.time) && (!i || x.time > history[i - 1].time)),
    'motion.history',
  )
  return history.findLast((s) => s.time <= time - delay)?.value ?? initial
}
/** Advance a damped scalar spring over a positive interval with explicit position and velocity. */
function spring(stiffness: number, drag: number, target: number, dt: number, prev: Spring): Spring {
  check(
    stiffness >= 0 &&
      drag >= 0 &&
      dt > 0 &&
      [stiffness, drag, target, dt, prev.position, prev.velocity].every(Number.isFinite),
    'motion.spring',
  )
  const velocity =
    (prev.velocity + dt * stiffness * (target - prev.position)) / (1 + dt * drag + dt * dt * stiffness)
  const position = prev.position + dt * velocity
  check([velocity, position].every(Number.isFinite), 'math.nonFinite')
  return { position, velocity }
}
/** Approach a target with exponential gain and a maximum speed. */
function follow(target: number, gain: number, speed: number, dt: number, previous: number) {
  check(
    gain >= 0 && speed >= 0 && dt > 0 && [target, gain, speed, dt, previous].every(Number.isFinite),
    'motion.follow',
  )
  const change = (target - previous) * -Math.expm1(-gain * dt)
  return previous + Math.min(speed * dt, Math.max(-speed * dt, change))
}
/** Recipe outputs remain composable with pose.add, pose.layer and other signals. */
export const motion = {
  /** Apply an angular signal to masked joints around a local axis. */
  oscillate,
  /** Generate reproducible angular deltas from a seed, sample index and stable joint keys. */
  noise,
  /** Read the latest history value at or before a delayed time, falling back to an initial value. */
  lag,
  /** Advance a damped scalar spring over a positive interval with explicit position and velocity. */
  spring,
  /** Approach a target with exponential gain and a maximum speed. */
  follow,
  /** Convert sampled wind speed into a masked rotation delta using radians per speed unit. */
  sway: (wind: number, radiansPerSpeed: number, axis: Vec3, mask: Mask, l: LocalPose) =>
    pose.delta(l, oscillate(wind * radiansPerSpeed, axis, mask, l)),
  /** Produce chest rotation and an inhale coefficient from one shared phase. */
  breathe: (phase: number, amplitude: number, axis: Vec3, chest: string, l: LocalPose) => {
    const inhale = 0.5 + 0.5 * waveform.sine(1, phase)
    return {
      delta: pose.delta(l, oscillate(inhale * amplitude, axis, { [chest]: 1 }, l)),
      coefficients: { inhale },
    }
  },
  /** Envelope a seeded angular perturbation at the supplied sample time. */
  shake: (
    seed: number,
    sample: number,
    envelope: Curve,
    time: number,
    axis: Vec3,
    mask: Mask,
    l: LocalPose,
  ) => noise(seed, sample, curve.sample(envelope, time), axis, mask, l),
  /** Apply one impulse per event key and return the updated consumed-key history. */
  recoil: (
    key: string,
    previous: readonly string[],
    impulse: number,
    shape: Curve,
    elapsed: number,
    axis: Vec3,
    mask: Mask,
    l: LocalPose,
  ) => {
    check(key && elapsed >= 0, 'motion.impulse')
    const seen = previous.includes(key)
    return {
      delta: pose.delta(l, oscillate(seen ? 0 : impulse * curve.sample(shape, elapsed), axis, mask, l)),
      next: seen ? previous : [...previous, key],
    }
  },
  /** Sample a preparatory curve during the interval immediately before a target time. */
  anticipate: (span: number, shape: Curve, t: number, target: number) => {
    check(span > 0 && Number.isFinite(span), 'motion.span')
    return t < -span || t >= 0 ? 0 : curve.sample(shape, 1 + t / span) * target
  },
  /** Add a curve-driven displacement bounded by a nonnegative peak. */
  overshoot: (peak: number, shape: Curve, t: number, value: number) => {
    check(peak >= 0 && Number.isFinite(peak), 'motion.peak')
    return value + Math.max(-peak, Math.min(peak, curve.sample(shape, t)))
  },
  /** Advance a critically damped spring toward its rest target. */
  settle: (damping: number, target: number, dt: number, prev: Spring) =>
    spring(damping * damping, 2 * damping, target, dt, prev),
  /** Delay a recorded signal by one additional interval at each successive key. */
  propagate: <T>(
    keys: readonly string[],
    delay: number,
    history: readonly { time: number; value: T }[],
    time: number,
    initial: T,
  ) => Object.fromEntries(keys.map((k, i) => [k, lag(i * delay, history, time, initial)])),
  /** Shift a cyclic phase independently for each named signal. */
  phaseOffset: (offsets: Mask, phase: number) =>
    Object.fromEntries(Object.entries(offsets).map(([k, d]) => [k, waveform.phaseShift(phase, d)])),
  /** Spread a rotation into a sparse patch using joint weights that sum to one. */
  distribute: (weights: Mask, radians: number, axis: Vec3, l: LocalPose) => {
    check(Math.abs(Object.values(weights).reduce((x, y) => x + y, 0) - 1) < 1e-8, 'motion.weights')
    return pose.extract(weights, oscillate(radians, axis, weights, l))
  },
}
