/** Secondary point chains. Return the next state separately from the sampled pose. @module */
import { dynamics, type Particle, type Link, type ContactSet } from '@everlight/dynamics'
import type { Vec3 } from 'everlight-engine/spatial'
/** Advance a driven endpoint independently of the reference pose. */
function followThrough(p: Particle, goal: Vec3, k: number, c: number, dt: number) {
  return dynamics.integrate(p, dynamics.spring(p, goal, k, c), dt)
}
/** Make a particle stationary at an exact attachment point. */
function pin(p: Particle, position: Vec3): Particle {
  return { ...reset(p, position), inverseMass: 0 }
}
/** Advance a chain with uniform external load and explicit substeps. */
function chain(
  points: readonly Particle[],
  links: readonly Link[],
  wind: Vec3,
  dt: number,
  substeps = 1,
  contacts?: ContactSet,
) {
  return dynamics.step(
    points,
    points.map(() => dynamics.force(wind)),
    links,
    dt,
    substeps,
    4,
    contacts,
  )
}
/** Project two points to a fixed separation. */
function limit(a: Particle, b: Particle, length: number, h: number) {
  return dynamics.distance(a, b, length, 0, h)
}
function reset(p: Particle, position: Vec3): Particle {
  if (
    !(p.inverseMass >= 0 && Number.isFinite(p.inverseMass)) ||
    position.length !== 3 ||
    !position.every(Number.isFinite)
  )
    throw RangeError('secondary.attachment')
  return { ...p, position, velocity: [0, 0, 0] }
}
/** Compute the apparent force from reference-frame acceleration, scaled by a nonnegative ratio. */
function inertialLoad(p: Particle, acceleration: Vec3, ratio: number) {
  if (!Number.isFinite(ratio) || ratio < 0) throw RangeError('secondary.inertia')
  return dynamics.force(
    dynamics.gravity(p, [-ratio * acceleration[0], -ratio * acceleration[1], -ratio * acceleration[2]]),
  )
}
export const secondary = {
  inertialLoad,
  chain,
  /** Follow a target using one damped spring integration. */
  followThrough,

  pin,

  limit,

  springBone: followThrough,
  /** Apply an impulse without advancing position. */
  inertia: dynamics.impulse,
  /** Attenuate velocity exponentially. */
  drag: dynamics.damping,
  /** Declare a uniform force vector for a chain. */
  wind: dynamics.force,
  /** Teleport the endpoint and clear its velocity. */
  reset,
  /** Project a dynamic particle above a horizontal plane and remove inward velocity. */
  collide: (p: Particle, floor: number): Particle => {
    if (!Number.isFinite(floor)) throw RangeError('secondary.floor')
    dynamics.impulse(p, [0, 0, 0])
    return !p.inverseMass || p.position[1] > floor
      ? p
      : {
          ...p,
          position: [p.position[0], floor, p.position[2]],
          velocity: [p.velocity[0], Math.max(0, p.velocity[1]), p.velocity[2]],
        }
  },
}
