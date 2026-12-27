/** Explicit SI point dynamics and compliant distance constraints. @module */
import { meshSolver, type MeshHit } from './mesh.js'
export { meshSolver as compileMeshProjector, type MeshHit } from './mesh.js'
export type { MeshCollider, MeshContacts } from './broadphase.js'
import { sweep } from './sweep.js'
export type { Feature, SweepHit } from './sweep.js'
import { projectDistance } from 'everlight-engine/solver'
import { requireSpatial as ensure, type Vec3 } from 'everlight-engine/spatial'
import { candidates, collisionSolver, type Collision, type ContactSet } from './collision.js'
export type { Collision, ContactSet, ContactRule } from './collision.js'
export type Particle = Readonly<{ position: Vec3; velocity: Vec3; inverseMass: number }>
export type Load<U extends 'N' | 'Nm'> = Readonly<{ unit: U; value: Vec3 }>
export type Link = Readonly<{ i: number; j: number; rest: number; compliance: number }>
function vector(f: (i: number) => number): Vec3 {
  const v: Vec3 = [f(0), f(1), f(2)]
  ensure(v.every(Number.isFinite), 'dynamics.vector')
  return v
}
const scale = (v: Vec3, s: number) => vector((i) => v[i] * s)
const diff = (a: Vec3, b: Vec3) => vector((i) => a[i] - b[i])
function finite3(v: Vec3) {
  return v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
}
function check(p: Particle) {
  ensure(
    p.inverseMass >= 0 && Number.isFinite(p.inverseMass) && finite3(p.position) && finite3(p.velocity),
    'dynamics.particle',
  )
}
function stepSize(h: number) {
  ensure(h > 0 && Number.isFinite(h), 'dynamics.time')
}
/** Compute an isolated one-step prediction under an explicit force. */
function integrate(p: Particle, force: Vec3, dt: number): Particle {
  check(p)
  stepSize(dt)
  ensure(finite3(force), 'dynamics.force')
  if (!p.inverseMass) return p
  const velocity = vector((i) => p.velocity[i] + force[i] * dt * p.inverseMass)
  return { ...p, velocity, position: vector((i) => p.position[i] + velocity[i] * dt) }
}
function distance(a: Particle, b: Particle, rest: number, compliance: number, h: number, lambda = 0) {
  check(a)
  check(b)
  return projectDistance(a, b, rest, compliance, h, lambda)
}
/** Integrate forces once per substep and project distance constraints in declared order.
 * A mesh contact set shares its candidate budget with explicit plane, sphere and particle rules.
 * Read meshHits for per-substep times and reaction impulses on kinematic colliders. */
function step(
  state: readonly Particle[],
  loads: readonly Load<'N'>[],
  links: readonly Link[],
  dt: number,
  substeps = 1,
  iterations = 4,
  contacts: ContactSet = { rules: [], budget: 0 },
) {
  stepSize(dt)
  const rules = candidates(contacts, state.length, links)
  const hits: (Collision & { substep: number })[] = []
  const meshHits: MeshHit[] = [],
    meshCandidates: number[] = []
  ensure(
    Number.isInteger(substeps) &&
      substeps >= 1 &&
      substeps <= 4 &&
      Number.isInteger(iterations) &&
      iterations >= 1 &&
      iterations <= 8 &&
      (links.length + rules.length) * iterations * substeps <= 1_000_000,
    'motion.stepBudget',
  )
  ensure(loads.length === state.length && loads.every((l) => l.unit === 'N'), 'dynamics.unit')
  for (const { i, j } of links)
    ensure(
      i !== j && [i, j].every((k) => Number.isInteger(k) && k >= 0 && k < state.length),
      'dynamics.index',
    )
  const h = dt / substeps,
    lambda = links.map(() => 0)
  let points = [...state]
  for (let s = 0; s < substeps; s++) {
    const prev = points
    points = prev.map((p, i) => integrate(p, loads[i].value, h))
    const collision = collisionSolver(rules, prev, points)
    const mesh = contacts.mesh
      ? meshSolver(
          contacts.mesh,
          Math.min(
            contacts.budget - rules.length,
            Math.floor(1_000_000 / (iterations * substeps)) - rules.length - links.length,
          ),
          prev,
          s,
          substeps,
          h,
        )
      : undefined
    lambda.fill(0)
    for (let n = 0; n < iterations; n++) {
      for (const [k, { i, j, rest, compliance }] of links.entries()) {
        // Integration checked velocities. Projection only updates positions and
        // validates the two point masses, step, compliance and multiplier itself.
        const r = projectDistance(points[i], points[j], rest, compliance, h, lambda[k])
        points[i] = r.a
        points[j] = r.b
        lambda[k] = r.lambda
      }
      collision.project(points)
      mesh?.project(points)
    }
    points = points.map((p, i) =>
      p.inverseMass ? { ...p, velocity: scale(diff(p.position, prev[i].position), 1 / h) } : p,
    )
    for (const hit of collision.resolve(points)) hits.push({ ...hit, substep: s })
    if (mesh) {
      const result = mesh.resolve(points)
      meshHits.push(...result.hits)
      meshCandidates.push(result.candidates)
      hits.push(...result.hits)
    }
    if (rules.length || mesh) points.forEach(check)
  }
  return { points, lambda, hits, meshHits, meshCandidates }
}
/** Convert a positive mass in kilograms to inverse mass. */
function mass(kg: number) {
  ensure(kg > 0 && Number.isFinite(kg) && Number.isFinite(1 / kg), 'dynamics.mass')
  return 1 / kg
}
/** Apply exponential velocity decay over positive elapsed time. */
function damping(p: Particle, gain: number, h: number) {
  stepSize(h)
  check(p)
  ensure(gain >= 0 && Number.isFinite(gain), 'dynamics.damping')
  return { ...p, velocity: scale(p.velocity, Math.exp(-gain * h)) }
}
/** Evaluate a linear spring and damper pulling a point toward a target. */
function spring(p: Particle, goal: Vec3, k: number, c: number) {
  check(p)
  ensure(k >= 0 && c >= 0 && [k, c].every(Number.isFinite), 'dynamics.spring')
  return vector((i) => k * (goal[i] - p.position[i]) - c * p.velocity[i])
}
function impulse(p: Particle, j: Vec3): Particle {
  check(p)
  ensure(j.length === 3 && j.every(Number.isFinite), 'dynamics.impulse')
  return { ...p, velocity: vector((i) => p.velocity[i] + j[i] * p.inverseMass) }
}
export type Impulse = Readonly<{ key: string; value: Vec3 }>
/** Apply each keyed impulse once and return a ledger suitable for rollback.
 * Reusing a key with a different momentum is rejected before publication. */
function impulses(p: Particle, events: readonly Impulse[], ledger: readonly Impulse[] = []) {
  check(p)
  const seen = new Map<string, Impulse>()
  let point = p
  for (const [list, apply] of [
    [ledger, false],
    [events, true],
  ] as const)
    for (const e of list) {
      ensure(e.key && e.value.length === 3 && e.value.every(Number.isFinite), 'dynamics.impulse')
      const prior = seen.get(e.key)
      if (prior) {
        ensure(
          prior.value.every((v, i) => v === e.value[i]),
          'dynamics.duplicate',
        )
        continue
      }
      seen.set(e.key, { key: e.key, value: scale(e.value, 1) })
      if (apply) point = impulse(point, e.value)
    }
  return { point, ledger: [...seen.values()] }
}
/** Predict a position Verlet step from explicit history using exponential drag.
 * After a collision, reconstruct the previous position from the corrected velocity. */
function verlet(p: Particle, previous: Vec3, force: Vec3, h: number, drag = 0) {
  check(p)
  stepSize(h)
  ensure(
    previous.length === 3 &&
      force.length === 3 &&
      [...previous, ...force, drag].every(Number.isFinite) &&
      drag >= 0,
    'dynamics.verlet',
  )
  const velocity = vector((i) => ((p.position[i] - previous[i]) * Math.exp(-drag * h)) / h)
  const point = integrate(p.inverseMass ? { ...p, velocity } : p, force, h)
  return { point, previous: p.position }
}
export const dynamics = {
  sweep,
  /** Advance a particle with semi-implicit Euler, keeping infinite mass fixed. */
  integrate,

  predict: integrate,
  /** Project one compliant distance, carrying lambda between iterations in the same step. */
  distance,

  step,

  mass,

  damping,

  spring,
  /** Invert the positive diagonal inertia in principal axes. */
  inertia: (diagonal: Vec3) => vector((i) => mass(diagonal[i])),
  /** Divide displacement by a positive interval in seconds. */
  velocity: (a: Vec3, b: Vec3, h: number) => {
    stepSize(h)
    return scale(diff(b, a), 1 / h)
  },
  /** Divide angular displacement in radians by elapsed seconds. */
  angularVelocity: (radians: Vec3, h: number) => {
    stepSize(h)
    return scale(radians, 1 / h)
  },
  /** Tag a finite vector in newtons. */
  force: (v: Vec3): Load<'N'> => ({ value: scale(v, 1), unit: 'N' }),
  /** Tag a finite moment in newton metres. */
  torque: (v: Vec3): Load<'Nm'> => ({ value: scale(v, 1), unit: 'Nm' }),
  /** Adjust velocity by impulse times inverse mass. */
  impulse,
  impulses,
  verlet,
  /** Convert gravity into force and preserve fixed particles. */
  gravity: (p: Particle, g: Vec3 = [0, -9.80665, 0]) => {
    check(p)
    return scale(g, p.inverseMass ? 1 / p.inverseMass : 0)
  },
  /** Compute quadratic drag opposing point velocity. */
  drag: (p: Particle, k: number) => {
    check(p)
    ensure(k >= 0 && Number.isFinite(k), 'dynamics.drag')
    return scale(p.velocity, -k * Math.hypot(...p.velocity))
  },
  /** Oppose nonzero tangential motion at the Coulomb friction limit. */
  friction: (tangent: Vec3, normalForce: number, mu: number) => {
    ensure(mu >= 0 && normalForce >= 0 && [mu, normalForce].every(Number.isFinite), 'dynamics.friction')
    const length = Math.hypot(...tangent)
    return scale(tangent, length ? (-mu * normalForce) / length : 0)
  },
  /** Clamp each velocity feedback command to the symmetric actuator limit. */
  motor: (target: Vec3, velocity: Vec3, gain: number, max: number) => {
    ensure(
      max >= 0 && gain >= 0 && [max, gain, ...target, ...velocity].every(Number.isFinite),
      'dynamics.motor',
    )
    return vector((i) => Math.max(-max, Math.min(max, gain * (target[i] - velocity[i]))))
  },
}
