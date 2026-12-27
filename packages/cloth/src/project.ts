import {
  sweptContact,
  contactConstraint,
  type SurfaceCandidate,
  type CollisionHit,
  type EdgeCandidate,
} from './contact.js'
import {
  compileMeshProjector,
  type MeshContacts,
  type MeshHit,
  dynamics,
  type Link,
  type Load,
  type Particle,
} from '@everlight/dynamics'
import {
  add,
  cellVolume,
  cross,
  dot,
  mul,
  reject,
  sub,
  unit,
  vector,
  type Cell,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'

export type Hinge = { kind: 'hinge'; vertices: Cell; angle: number; compliance: number }
type Volume = { kind: 'volume'; vertices: Cell; target: number; compliance: number }
type Limit = { kind: 'maximum'; point: number; pin: number; max: number }
type Contact = { kind: 'minimum'; i: number; j: number; minimum: number; normal: Vector }
export type ClothRule = Link | Hinge | Limit | Contact | SurfaceCandidate | EdgeCandidate
type Elastic = { kind: 'corotated'; vertices: Cell; basis: Vectors; compliance: number }
export type Rule = ClothRule | Volume | Elastic
type ActiveRule = Exclude<Rule, SurfaceCandidate | EdgeCandidate> | CollisionHit
type Constraint = { value: number; gradients: Vectors }
function vec(v: Vector): Vec3 {
  vector(v)
  return [v[0], v[1], v[2]]
}
/** Evaluate the signed dihedral about a shared edge and its four analytic gradients. */
export function dihedral([a, b, c, d]: Vectors): Constraint {
  const axis = sub(b, a),
    ac = sub(c, a),
    ad = sub(d, a),
    e = unit(axis)
  const m = cross(e, ac),
    n = cross(ad, e),
    u = unit(m),
    v = unit(n)
  const value = Math.atan2(dot(e, cross(u, v)), dot(u, v))
  const gc = mul(u, -1 / Math.hypot(...m)),
    gd = mul(v, -1 / Math.hypot(...n))
  const x = dot(axis, ac) / dot(axis, axis),
    y = dot(axis, ad) / dot(axis, axis)
  const gb = add(mul(gc, -x), mul(gd, -y)),
    ga = add(mul(gc, x - 1), mul(gd, y - 1))
  return { value, gradients: [ga, gb, gc, gd] }
}
function volume([a, b, c, d]: Vectors, target: number): Constraint {
  const ab = sub(b, a),
    ac = sub(c, a),
    ad = sub(d, a)
  const gb = mul(cross(ac, ad), 1 / 6),
    gc = mul(cross(ad, ab), 1 / 6),
    gd = mul(cross(ab, ac), 1 / 6)
  const ga = mul(add(add(gb, gc), gd), -1)
  return { value: cellVolume([0, 1, 2, 3], [a, b, c, d]) - target, gradients: [ga, gb, gc, gd] }
}
function cofactor(columns: Vectors) {
  return [0, 1, 2].map((i) => cross(columns[(i + 1) % 3], columns[(i + 2) % 3]))
}
/** Compute the three gradients of the non-origin linear tetrahedral basis functions. */
export function restBasis(vertices: Cell, rest: Vectors) {
  const volume = cellVolume(vertices, rest)
  return cofactor(vertices.slice(1).map((i) => sub(rest[i], rest[vertices[0]]))).map((v) =>
    mul(v, 1 / (6 * volume)),
  )
}
function norm(a: Vectors) {
  return Math.hypot(...a.flat())
}
// Scaled Newton polar iteration converges to the closest proper orthogonal factor for det(F)>0.
function polar(F: Vectors) {
  let R = F
  for (let i = 0; i < 16; i++) {
    const C = cofactor(R),
      det = dot(R[0], C[0])
    if (!(det > 0) || !Number.isFinite(det)) reject('geometry.invertedCell')
    const inverseT = C.map((c) => mul(c, 1 / det)),
      scale = Math.sqrt(norm(inverseT) / norm(R))
    const next = R.map((v, k) => mul(add(mul(v, scale), mul(inverseT[k], 1 / scale)), 0.5))
    if (norm(next.map((v, k) => sub(v, R[k]))) <= 1e-12) return next
    R = next
  }
  reject('cloth.polar')
}
function apply(columns: Vectors, v: Vector) {
  return columns.reduce((sum, column, k) => add(sum, mul(column, v[k])), [0, 0, 0])
}
function corotated(points: Vectors, basis: Vectors): Constraint {
  const edges = points.slice(1).map((p) => sub(p, points[0]))
  const F = [0, 1, 2].map((j) =>
    apply(
      edges,
      basis.map((g) => g[j]),
    ),
  )
  const R = polar(F),
    strain = F.map((v, j) => sub(v, R[j])),
    value = norm(strain)
  // Differentiating min_R ||F-R|| at its optimum leaves only the F derivative.
  const tail = basis.map((g) => mul(apply(strain, g), value > 1e-12 ? 1 / value : 0))
  const first = tail.reduce((sum, v) => sub(sum, v), [0, 0, 0])
  return { value, gradients: [first, ...tail] }
}
function evaluate(r: Exclude<ActiveRule, Link>, p: Vectors): Constraint {
  if (r.kind === 'contact') return contactConstraint(r, p)
  if (r.kind === 'volume') return volume(p, r.target)
  if (r.kind === 'corotated') return corotated(p, r.basis)
  if (r.kind === 'hinge') {
    const { value, gradients } = dihedral(p)
    const delta = value - r.angle
    return { value: Math.atan2(Math.sin(delta), Math.cos(delta)), gradients }
  }
  const d = sub(p[0], p[1]),
    l = Math.hypot(...d)
  if (r.kind === 'minimum') {
    const n = l > 1e-12 ? unit(d) : unit(r.normal)
    return { value: l - r.minimum, gradients: [n, mul(n, -1)] }
  }
  const n = l > 1e-12 ? unit(d) : [0, 0, 0]
  return { value: r.max - l, gradients: [mul(n, -1), n] }
}
function project(points: Particle[], rule: ActiveRule, h: number, lambda: number) {
  if (!('kind' in rule)) {
    const { i, j } = rule
    const result = dynamics.distance(points[i], points[j], rule.rest, rule.compliance, h, lambda)
    points[i] = result.a
    points[j] = result.b
    return result.lambda
  }
  const keys =
    rule.kind === 'maximum'
      ? [rule.point, rule.pin]
      : rule.kind === 'minimum'
        ? [rule.i, rule.j]
        : rule.vertices
  const { value, gradients } = evaluate(
    rule,
    keys.map((i) => points[i].position),
  )
  const unilateral = rule.kind === 'minimum' || rule.kind === 'maximum' || rule.kind === 'contact'
  const alpha = 'compliance' in rule ? rule.compliance / (h * h) : 0
  const denom = keys.reduce((s, k, i) => s + points[k].inverseMass * dot(gradients[i], gradients[i]), 0)
  if (!denom) {
    if ((unilateral ? -value : Math.abs(value)) > 1e-10) reject('cloth.infeasible')
    return 0
  }
  const candidate = lambda - (value + alpha * lambda) / (denom + alpha)
  const next = unilateral ? Math.max(0, candidate) : candidate
  for (const [j, k] of keys.entries()) {
    const p = points[k]
    if (p.inverseMass)
      points[k] = {
        ...p,
        position: vec(add(p.position, mul(gradients[j], p.inverseMass * (next - lambda)))),
      }
  }
  return next
}
/** Integrate once per substep and project all equality and unilateral rules in their declared order. */
export function simulate(
  initial: readonly Particle[],
  loads: readonly Load<'N'>[],
  rules: readonly Rule[],
  substeps: number,
  iterations: number,
  collisions?: MeshContacts & { budget: number },
) {
  if (
    !Number.isSafeInteger(substeps) ||
    substeps < 1 ||
    substeps > 4 ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    iterations > 8 ||
    rules.length * substeps * iterations > 1_000_000
  )
    reject('motion.stepBudget')
  if (initial.length !== loads.length || loads.some((l) => l.unit !== 'N')) reject('dynamics.unit')
  for (const rule of rules) {
    const keys =
      'vertices' in rule ? rule.vertices : 'point' in rule ? [rule.point, rule.pin] : [rule.i, rule.j]
    if (new Set(keys).size !== keys.length || keys.some((i) => !Number.isSafeInteger(i) || !initial[i]))
      reject('cloth.index')
    if ('compliance' in rule && (!Number.isFinite(rule.compliance) || rule.compliance < 0))
      reject('cloth.compliance')
    if ('kind' in rule) {
      if (
        rule.kind === 'maximum' &&
        (!(rule.max > 0) || !Number.isFinite(rule.max) || initial[rule.pin].inverseMass !== 0)
      )
        reject('cloth.tether')
      if (rule.kind === 'minimum' && (!(rule.minimum > 0) || !Number.isFinite(rule.minimum)))
        reject('cloth.minimum')
      if (rule.kind === 'hinge' && !Number.isFinite(rule.angle)) reject('cloth.hinge')
    }
  }
  const h = 1 / (60 * substeps),
    lambda = rules.map(() => 0)
  let points = [...initial]
  const meshHits: MeshHit[] = [],
    meshCandidates: number[] = []
  const contacts: { substep: number; rule: number; contact: CollisionHit; tangent: Vector }[] = []
  for (let s = 0; s < substeps; s++) {
    const previous = points
    points = previous.map((p, i) => dynamics.integrate(p, loads[i].value, h))
    lambda.fill(0)
    const mesh = collisions
      ? compileMeshProjector(
          collisions,
          Math.min(collisions.budget, Math.floor(1_000_000 / (iterations * substeps)) - rules.length),
          previous,
          s,
          substeps,
          h,
        )
      : undefined
    const records = new Map<number, (typeof contacts)[number]>()
    const active: (ActiveRule | undefined)[] = rules.map((r) =>
      'kind' in r && (r.kind === 'surface' || r.kind === 'edge') ? undefined : r,
    )
    for (let j = 0; j < iterations; j++) {
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i]
        if (!active[i] && 'kind' in r && (r.kind === 'surface' || r.kind === 'edge')) {
          const contact = sweptContact(
            r,
            r.vertices.map((k) => previous[k].position),
            r.vertices.map((k) => points[k].position),
          )
          if (contact) {
            active[i] = contact
            const record = { substep: s, rule: i, contact, tangent: [0, 0, 0] as Vector }
            records.set(i, record)
            contacts.push(record)
          }
        }
        const selected = active[i]
        if (selected) lambda[i] = project(points, selected, h, lambda[i])
        const record = records.get(i)
        if (record && record.contact.friction)
          record.tangent = friction(record.contact, previous, points, lambda[i], record.tangent)
      }
      mesh?.project(points)
    }
    points = points.map((p, i) =>
      p.inverseMass ? { ...p, velocity: dynamics.velocity(previous[i].position, p.position, h) } : p,
    )
    if (mesh) {
      const out = mesh.resolve(points)
      meshHits.push(...out.hits)
      meshCandidates.push(out.candidates)
    }
  }
  return { points, lambda, contacts, meshHits, meshCandidates }
}
// Project the accumulated tangential multiplier onto a disk of radius mu * lambdaNormal.
// Using relative displacement makes uniform body translation frictionless.
function friction(
  hit: CollisionHit,
  before: Particle[],
  points: Particle[],
  lambda: number,
  old: Vector,
): Vector {
  const { normal, vertices, coefficients } = hit
  let relative = [0, 0, 0],
    denom = 0
  for (const [j, k] of vertices.entries()) {
    const w = coefficients[j]
    relative = add(relative, mul(sub(points[k].position, before[k].position), w))
    denom += points[k].inverseMass * w * w
  }
  if (!denom) return old
  const slip = sub(relative, mul(normal, dot(normal, relative)))
  const trial = sub(old, mul(slip, 1 / denom)),
    length = Math.hypot(...trial),
    limit = hit.friction * lambda
  const next = length > limit ? mul(trial, limit / length) : trial
  for (const [j, k] of vertices.entries()) {
    const p = points[k]
    if (p.inverseMass)
      points[k] = {
        ...p,
        position: vec(add(p.position, mul(sub(next, old), p.inverseMass * coefficients[j]))),
      }
  }
  return next
}
