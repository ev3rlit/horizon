import type { MeshContacts } from './broadphase.js'
import { requireSpatial as ensure, type Vec3 } from 'everlight-engine/spatial'
import type { Link, Particle } from './index.js'

type Material = { friction?: number; restitution?: number }
export type ContactRule = Material & { key: string; i: number } & (
    | { kind: 'plane'; normal: Vec3; offset: number; thickness?: number }
    | { kind: 'sphere'; center: Vec3; radius: number }
    | { kind: 'pair'; j: number; distance: number }
  )
export type ContactSet = { rules: readonly ContactRule[]; budget: number; mesh?: MeshContacts }
export type Collision = { key: string; normal: Vec3; multiplier: number; approach: number }
const add = (v: Vec3, n: Vec3, x: number): Vec3 => [v[0] + x * n[0], v[1] + x * n[1], v[2] + x * n[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const zero: Vec3 = [0, 0, 0]
function unit(v: Vec3) {
  const d = Math.hypot(...v)
  ensure(v.length === 3 && Number.isFinite(d) && d > 1e-12, 'dynamics.normal')
  return add(zero, v, 1 / d)
}
function length(d: number) {
  ensure(d >= 0 && Number.isFinite(d), 'dynamics.clearance')
  return d
}
function pair(i: number, j: number) {
  return i < j ? i + ',' + j : j + ',' + i
}
/** Order candidate contacts by stable identity, excluding directly linked neighbours before budgeting. */
export function candidates(set: ContactSet, count: number, links: readonly Link[]) {
  const edges = new Set(links.map((l) => pair(l.i, l.j)))
  const names = new Set<string>(),
    pairs = new Set<string>()
  const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < count
  ensure(Number.isSafeInteger(set.budget) && set.budget >= 0, 'motion.stepBudget')
  const accepted: ContactRule[] = []
  for (const r of set.rules) {
    ensure(r.key && !names.has(r.key) && valid(r.i), 'dynamics.contact')
    names.add(r.key)
    length(r.friction ?? 0)
    ensure(length(r.restitution ?? 0) <= 1, 'dynamics.restitution')
    if (r.kind === 'pair') {
      const k = pair(r.i, r.j)
      ensure(valid(r.j) && r.j !== r.i && !pairs.has(k), 'dynamics.pair')
      length(r.distance)
      pairs.add(k)
      if (edges.has(k)) continue
    } else if (r.kind === 'sphere') {
      ensure(r.center.length === 3 && r.center.every(Number.isFinite), 'dynamics.sphere')
      length(r.radius)
    } else {
      ensure(r.kind === 'plane' && Number.isFinite(r.offset), 'dynamics.plane')
      unit(r.normal)
      length(r.thickness ?? 0)
    }
    ensure(accepted.length < set.budget, 'motion.stepBudget')
    accepted.push(r)
  }
  return accepted.sort((a, b) => (a.key < b.key ? -1 : 1))
}
function direction(r: ContactRule, a: Vec3, b: Vec3, old: Vec3) {
  if (r.kind === 'plane') {
    const n = unit(r.normal)
    return { n, gap: dot(a, n) - r.offset - (r.thickness ?? 0) }
  }
  const radius = r.kind === 'pair' ? r.distance : r.radius
  const rel = add(a, b, -1),
    delta = add(rel, old, -1)
  const speed2 = dot(delta, delta)
  // Earliest intersection of the relative sweep. Keep its tangent half-space
  // during projection so fast particles cannot exchange sides in one substep.
  if (speed2 > 0 && dot(old, old) >= radius * radius && radius > 0) {
    const m = dot(delta, old),
      det = m * m - speed2 * (dot(old, old) - radius * radius)
    if (det >= 0 && m < 0) {
      const t = (-m - Math.sqrt(det)) / speed2
      if (t >= 0 && t <= 1) {
        const n = unit(add(old, delta, t))
        return { n, gap: dot(rel, n) - radius }
      }
    }
  }
  const d = Math.hypot(...rel)
  return {
    n: d > 1e-12 ? unit(rel) : Math.hypot(...old) > 1e-12 ? unit(old) : ([1, 0, 0] as Vec3),
    gap: d - radius,
  }
}
/** Build the unilateral projection and velocity response for one substep.
 * The input points are solver scratch positions, never the caller's state. */
export function collisionSolver(
  rules: readonly ContactRule[],
  previous: readonly Particle[],
  predicted: readonly Particle[],
) {
  const states = rules.map((r) => {
    const a = predicted[r.i],
      b = r.kind === 'pair' ? predicted[r.j] : undefined
    const origin = r.kind === 'sphere' ? r.center : zero
    const old = add(previous[r.i].position, r.kind === 'pair' ? previous[r.j].position : origin, -1)
    const free = add(a.velocity, b?.velocity ?? zero, -1)
    const weight = a.inverseMass + (b?.inverseMass ?? 0)
    let multiplier = 0,
      normal = zero
    return {
      project(points: Particle[]) {
        const p = points[r.i],
          q = r.kind === 'pair' ? points[r.j] : undefined
        const { n, gap } = direction(r, p.position, q?.position ?? origin, old)
        ensure(Number.isFinite(gap), 'dynamics.range')
        if (!weight) {
          ensure(gap >= -1e-12, 'dynamics.infeasible')
          return
        }
        const next = Math.max(0, multiplier - gap / weight),
          delta = next - multiplier
        multiplier = next
        if (!next && !delta) return
        normal = n
        if (p.inverseMass) points[r.i] = { ...p, position: add(p.position, n, p.inverseMass * delta) }
        if (q?.inverseMass && r.kind === 'pair')
          points[r.j] = { ...q, position: add(q.position, n, -q.inverseMass * delta) }
      },
      resolve(points: Particle[]): Collision | undefined {
        if (multiplier <= 0) return
        const p = points[r.i],
          q = r.kind === 'pair' ? points[r.j] : undefined
        const actual = add(p.velocity, q?.velocity ?? zero, -1)
        const speed = dot(actual, normal),
          approach = Math.min(0, dot(free, normal))
        const bounce = -(r.restitution ?? 0) * approach
        const tangent = add(actual, normal, -speed)
        const friction = Math.min(
          1,
          ((r.friction ?? 0) * (bounce - approach)) / (Math.hypot(...tangent) || 1),
        )
        const response = add(add(zero, normal, bounce - speed), tangent, -friction)
        if (p.inverseMass)
          points[r.i] = { ...p, velocity: add(p.velocity, response, p.inverseMass / weight) }
        if (q?.inverseMass && r.kind === 'pair')
          points[r.j] = { ...q, velocity: add(q.velocity, response, -q.inverseMass / weight) }
        return { key: r.key, normal, multiplier, approach }
      },
    }
  })
  return {
    project(points: Particle[]) {
      for (const state of states) state.project(points)
    },
    resolve(points: Particle[]) {
      const hits: Collision[] = []
      for (const state of states) {
        const hit = state.resolve(points)
        if (hit) hits.push(hit)
      }
      return hits
    },
  }
}
