import { dot, add, mul, sub, reject, vector, type Vector } from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'
import { broadPhase, type MeshContacts, type MeshPair } from './broadphase.js'
import { sweep, type SweepHit } from './sweep.js'
import type { Particle } from './index.js'

/** Time is local to the substep. Reaction is the cumulative impulse on prescribed geometry, in N s. */
export type MeshHit = SweepHit &
  MeshPair & {
    substep: number
    multiplier: number
    tangent: Vector
    approach: number
    normalImpulse: number
    reaction: Vector
  }
type State = { hit: MeshHit; weights: Map<number, number>; mass: number }
function vec(v: Vector): Vec3 {
  vector(v)
  return [v[0], v[1], v[2]]
}
function combine(weights: Map<number, number>, get: (i: number) => Vector) {
  let sum = [0, 0, 0]
  for (const [i, w] of weights) sum = add(sum, mul(get(i), w))
  return sum
}
function bound(v: Vector, radius: number) {
  const n = Math.hypot(...v)
  return n > radius ? mul(v, radius / n) : v
}
/** Construct a substep contact projector. Collider vertices follow prescribed trajectories
 * with zero inverse mass. Their opposite impulses are returned as reactions. */
export function meshSolver(
  plan: MeshContacts,
  budget: number,
  previous: readonly Particle[],
  substep: number,
  steps: number,
  h: number,
) {
  if (
    !(h > 0) ||
    !Number.isFinite(h) ||
    !Number.isSafeInteger(substep) ||
    !Number.isSafeInteger(steps) ||
    substep < 0 ||
    substep >= steps
  )
    reject('dynamics.time')
  const { start, fixed, update } = broadPhase(
    plan,
    previous.map((p) => p.position),
    substep,
    steps,
    budget,
  )
  const count = previous.length
  const states = new Map<string, State>()
  let accepted = 0
  const frozen = (i: number) => fixed[i - count]
  const position = (points: Particle[], i: number) => (i < count ? points[i].position : frozen(i))
  const velocity = (points: Particle[], i: number) =>
    i < count
      ? points[i].inverseMass
        ? points[i].velocity
        : [0, 0, 0]
      : mul(sub(frozen(i), start[i]), 1 / h)
  function apply(state: State, points: Particle[], field: 'position' | 'velocity', amount: Vector) {
    const { weights, hit } = state
    for (const [i, w] of weights) {
      if (i >= count) {
        hit.reaction = add(hit.reaction, mul(amount, field === 'position' ? w / h : w))
        continue
      }
      const p = points[i]
      if (p.inverseMass)
        points[i] = { ...p, [field]: vec(add(p[field], mul(amount, w * p.inverseMass))) }
    }
  }
  function ordered() {
    return [...states.values()].sort(
      (a, b) => a.hit.time - b.hit.time || (a.hit.key < b.hit.key ? -1 : 1),
    )
  }
  /** Project one iteration into caller-owned solver scratch. Never pass a published particle array. */
  function project(points: Particle[]) {
    const pairs = update(points.map((p) => p.position))
    accepted = pairs.length
    for (const pair of pairs) {
      if (states.has(pair.key)) continue
      const hit = sweep(
        pair.feature,
        pair.indices.map((i) => start[i]),
        pair.indices.map((i) => position(points, i)),
        plan.thickness,
      )
      if (!hit) continue
      const weights = new Map<number, number>()
      pair.indices.forEach((i, k) => weights.set(i, (weights.get(i) ?? 0) + hit.coefficients[k]))
      let mass = 0
      for (const [i, w] of weights) mass += (points[i]?.inverseMass ?? 0) * w * w
      const approach = Math.min(
        0,
        dot(
          hit.normal,
          combine(weights, (i) => velocity(points, i)),
        ),
      )
      states.set(pair.key, {
        weights,
        mass,
        hit: {
          ...pair,
          ...hit,
          substep,
          approach,
          multiplier: 0,
          tangent: [0, 0, 0],
          normalImpulse: 0,
          reaction: [0, 0, 0],
        },
      })
    }
    for (const state of ordered()) {
      const { hit, weights, mass } = state,
        { normal } = hit
      const relative = combine(weights, (i) => position(points, i))
      const gap = dot(normal, relative) - plan.thickness
      if (!Number.isFinite(gap) || !Number.isFinite(mass)) reject('dynamics.range')
      if (!mass) {
        if (gap < -1e-10) reject('dynamics.infeasible')
        continue
      }
      const next = Math.max(0, hit.multiplier - gap / mass)
      const movement = sub(
        relative,
        combine(weights, (i) => start[i]),
      )
      const slip = sub(movement, mul(normal, dot(movement, normal)))
      const tangent = bound(sub(hit.tangent, mul(slip, 1 / mass)), next * hit.friction)
      const correction = add(mul(normal, next - hit.multiplier), sub(tangent, hit.tangent))
      apply(state, points, 'position', correction)
      hit.multiplier = next
      hit.tangent = tangent
    }
  }
  /** Apply velocity response once after reconstruction and return the substep ledger. */
  function resolve(points: Particle[]) {
    const hits: MeshHit[] = []
    for (const state of ordered()) {
      const { hit, mass, weights } = state
      if (!mass) continue
      const v = combine(weights, (i) => velocity(points, i)),
        vn = dot(v, hit.normal)
      const impulse = Math.max(0, (-hit.restitution * hit.approach - vn) / mass)
      if (!impulse && !hit.multiplier) continue
      const tangent = bound(mul(sub(v, mul(hit.normal, vn)), -1 / mass), hit.friction * impulse)
      apply(state, points, 'velocity', add(mul(hit.normal, impulse), tangent))
      hit.normalImpulse = impulse + hit.multiplier / h
      if (!Number.isFinite(hit.normalImpulse) || !hit.reaction.every(Number.isFinite))
        reject('dynamics.range')
      hits.push(hit)
    }
    return { hits, candidates: accepted }
  }
  return { project, resolve }
}
