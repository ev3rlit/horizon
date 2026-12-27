import { requireSpatial as check, transform, type Vec3 } from '../spatial/index.js'
import { constraint, type Rule } from '../constraints/index.js'
import type { Method, Problem, Solution } from './index.js'

export type PointMass = Readonly<{ position: Vec3; inverseMass: number }>
export type Particles = Readonly<Record<string, PointMass>>
function validate(p: PointMass) {
  check(
    p.inverseMass >= 0 &&
      Number.isFinite(p.inverseMass) &&
      p.position.length === 3 &&
      Number.isFinite(p.position[0]) &&
      Number.isFinite(p.position[1]) &&
      Number.isFinite(p.position[2]),
    'dynamics.particle',
  )
}
/** Project one distance while retaining the caller's other particle fields. */
export function projectDistance<A extends PointMass, B extends PointMass>(
  a: A,
  b: B,
  rest: number,
  compliance: number,
  h: number,
  lambda = 0,
) {
  validate(a)
  validate(b)
  check(h > 0 && Number.isFinite(h), 'dynamics.time')
  check(
    rest >= 0 &&
      compliance >= 0 &&
      Number.isFinite(rest) &&
      Number.isFinite(compliance) &&
      Number.isFinite(lambda),
    'dynamics.constraint',
  )
  const x = b.position[0] - a.position[0],
    y = b.position[1] - a.position[1],
    z = b.position[2] - a.position[2],
    length = Math.hypot(x, y, z),
    error = length - rest
  if (!(a.inverseMass + b.inverseMass) || !length) {
    check(Math.abs(error) < 1e-12 && lambda === 0, 'dynamics.infeasible')
    return { a, b, lambda }
  }
  const alpha = compliance / (h * h),
    d = -(error + alpha * lambda) / (a.inverseMass + b.inverseMass + alpha)
  function move<T extends PointMass>(p: T, sign: number): T {
    if (!p.inverseMass) return p
    const amount = sign * p.inverseMass * d
    const position: Vec3 = [
      p.position[0] + (amount * x) / length,
      p.position[1] + (amount * y) / length,
      p.position[2] + (amount * z) / length,
    ]
    check(
      Number.isFinite(d) &&
        Number.isFinite(position[0]) &&
        Number.isFinite(position[1]) &&
        Number.isFinite(position[2]),
      'math.nonFinite',
    )
    return { ...p, position }
  }
  return { a: move(a, -1), b: move(b, 1), lambda: lambda + d }
}
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const supported = new Set<Rule['kind']>([
  'distance',
  'collision',
  'plane',
  'volume',
  'bend',
  'position',
  'axis',
])
function validateRule(r: Rule, points: Particles) {
  check(
    supported.has(r.kind) &&
      new Set(r.refs).size === r.refs.length &&
      r.refs.every((k) => Object.hasOwn(points, k)),
    'solver.particleRule',
    r.id,
  )
}
function measure(r: Rule, positions: readonly Vec3[]) {
  const frames = Object.fromEntries(r.refs.map((key, i) => [key, transform.translation(positions[i])]))
  return constraint.residual({ frames, values: {} }, r)
}
// The signed angle wraps at pi. Differentiate the wrapped change, not the
// individually wrapped endpoint samples, to avoid a spurious jump of 2*pi.
function bendGradient(r: Rule, xs: Vec3[]) {
  const edge = Math.hypot(...subtract(xs[1], xs[0]))
  const h = edge * 1e-6
  check(h > 0 && Number.isFinite(h), 'solver.bendEdge', r.id)
  return xs.map((p, i): Vec3 => {
    const partial = (j: number) => {
      const low: [number, number, number] = [...p],
        high: [number, number, number] = [...p]
      low[j] -= h
      high[j] += h
      check(high[j] > low[j], 'solver.precision', r.id)
      const at = (v: Vec3) =>
        measure(
          r,
          xs.map((x, k) => (i === k ? v : x)),
        ).components[0]
      const diff = at(high) - at(low)
      return Math.atan2(Math.sin(diff), Math.cos(diff)) / (high[j] - low[j])
    }
    return [partial(0), partial(1), partial(2)]
  })
}
type Equation = { error: number; gradients: Vec3[]; inequality: boolean }
function equation(r: Rule, points: Particles): Equation {
  const xs = r.refs.map((k) => points[k].position)
  const [a, b, c, d] = xs
  if (r.kind === 'plane') {
    const sign = r.side === 'below' ? -1 : 1
    return {
      error: sign * (dot(a, r.target.normal) - r.target.offset),
      gradients: [scale(r.target.normal, sign)],
      inequality: r.side !== 'equal',
    }
  }
  if (r.kind === 'distance' || r.kind === 'collision') {
    const delta = subtract(b, a),
      length = Math.hypot(...delta)
    const n: Vec3 = length ? scale(delta, 1 / length) : [0, 0, 0]
    return { error: length - r.target, gradients: [scale(n, -1), n], inequality: r.kind === 'collision' }
  }
  const residual = measure(r, xs)
  if (r.kind === 'position' || r.kind === 'axis') {
    const [x, y, z] = residual.components
    const n: Vec3 = residual.raw ? scale([x, y, z], 1 / residual.raw) : [0, 0, 0]
    return { error: residual.raw, gradients: [n], inequality: false }
  }
  const error = residual.components[0]
  if (r.kind === 'bend') return { error, gradients: bendGradient(r, xs), inequality: false }
  check(r.kind === 'volume', 'solver.particleRule', r.id)
  const ab = subtract(b, a),
    ac = subtract(c, a),
    ad = subtract(d, a)
  const gb = scale(cross(ac, ad), 1 / 6),
    gc = scale(cross(ad, ab), 1 / 6),
    gd = scale(cross(ab, ac), 1 / 6)
  const ga = subtract(subtract(scale(gb, -1), gc), gd)
  return { error, gradients: [ga, gb, gc, gd], inequality: false }
}
function projectRule(r: Rule, points: Record<string, PointMass>, alpha: number, lambda: number) {
  const { error, gradients, inequality } = equation(r, points)
  if (inequality && error >= 0 && lambda === 0) return 0
  const effective = gradients.reduce((sum, v, i) => sum + points[r.refs[i]].inverseMass * dot(v, v), 0)
  check(Number.isFinite(effective) && Number.isFinite(alpha), 'math.nonFinite', r.id)
  if (!effective) {
    check(Math.abs(error + alpha * lambda) <= r.tolerance, 'solver.zeroGradient', r.id)
    return lambda
  }
  const next = lambda - (error + alpha * lambda) / (effective + alpha)
  const clamped = inequality ? Math.max(0, next) : next
  for (const [i, key] of r.refs.entries()) {
    const p = points[key]
    if (!p.inverseMass) continue
    const position = subtract(p.position, scale(gradients[i], p.inverseMass * (lambda - clamped)))
    check(position.every(Number.isFinite), 'math.nonFinite', r.id)
    points[key] = { ...p, position }
  }
  return clamped
}
/** Projection is separate from integration. Each invocation starts a new substep. */
export function particles<T extends Particles>(
  space: string,
  points: T,
  rules: readonly Rule[],
  revision = '1',
): Problem<T> {
  for (const p of Object.values(points)) validate(p)
  for (const r of rules) validateRule(r, points)
  return {
    space,
    variables: [],
    rules,
    initialRevision: revision,
    dt: 0,
    base: points,
    domain: 'particles',
  }
}
export function project<T>(method: Method, p: Problem<T>): Solution<T> {
  check(
    p.domain === 'particles' && p.base && p.variables.length === 0 && !p.adapter,
    'solver.unsupportedMethod',
  )
  const dt = method.kind === 'xpbd' ? method.dt! : 1
  check(dt > 0 && Number.isFinite(dt), 'dynamics.time')
  const points: Record<string, PointMass> = { ...(p.base as Particles) }
  const multipliers: Record<string, number> = Object.create(null)
  const active = p.rules.filter((r) => r.active && r.weight > 0)
  const conflicts: string[] = []
  for (const particle of Object.values(points)) validate(particle)
  const fixed = (r: Rule) => r.refs.every((k) => points[k].inverseMass === 0)
  const alpha = (r: Rule) => (r.compliance ?? method.compliance ?? 0) / (dt * dt)
  for (const r of active) {
    validateRule(r, points)
    check(
      r.weight === 1 && r.tier === 0 && (method.kind === 'xpbd' || !r.compliance),
      'solver.unsupportedRule',
      r.id,
    )
    if (
      fixed(r) &&
      !measure(
        r,
        r.refs.map((k) => points[k].position),
      ).satisfied
    )
      conflicts.push(r.id)
    multipliers[r.id] = 0
  }
  let iterations = 0
  if (!conflicts.length)
    for (; iterations < method.maxIterations; iterations++)
      for (const r of active) {
        if (fixed(r)) continue
        if (r.kind === 'distance') {
          const [i, j] = r.refs
          const result = projectDistance(
            points[i],
            points[j],
            r.target,
            r.compliance ?? method.compliance ?? 0,
            dt,
            multipliers[r.id],
          )
          points[i] = result.a
          points[j] = result.b
          multipliers[r.id] = result.lambda
        } else multipliers[r.id] = projectRule(r, points, alpha(r), multipliers[r.id])
      }
  const frames = Object.fromEntries(
    Object.entries(points).map(([k, v]) => [k, transform.translation(v.position)]),
  )
  const residuals = p.rules.map((r) => constraint.residual({ frames, values: {} }, r))
  const publishable = !conflicts.length && residuals.every((r) => !r.hard || r.satisfied)
  const settled = active.every((r) => {
    const { error, inequality } = equation(r, points)
    const lambda = multipliers[r.id]
    return inequality && lambda === 0
      ? error >= -r.tolerance
      : Math.abs(error + alpha(r) * lambda) <= r.tolerance
  })
  return {
    value: points as T,
    method: method.kind,
    iterations,
    residuals,
    active: active.map((r) => r.id),
    clamped: [],
    conflicts,
    rankDeficient: false,
    publishable,
    status: conflicts.length ? 'infeasible' : settled && publishable ? 'converged' : 'exhausted',
    multipliers,
    cost: residuals.reduce((sum, r, i) => sum + p.rules[i].weight * r.normalized ** 2, 0),
    stateNext: { revision: p.initialRevision, dt, values: {} },
  }
}
