/** Bounded, deterministic least squares and adapters for model-specific solvers. @module */
import { constraint, type Rule, type Residual, type ConstraintState } from '../constraints/index.js'
import { requireSpatial as check, type Vec3, type Mat4, quat, transform } from '../spatial/index.js'
import { particles, project } from './projection.js'
export { projectDistance, type PointMass, type Particles } from './projection.js'
import { solveChain } from '../animation/two-bone.js'
import { atRow, transforms } from '../animation/rigid.js'

export type Dof = 'tx' | 'ty' | 'tz' | 'rx' | 'ry' | 'rz' | 'scalar'
export type Variable = Readonly<{
  key: string
  frame: string
  dof: Dof
  min: number
  max: number
  initial: number
  scale: number
  fixed: boolean
}>
type Values = Readonly<Record<string, number>>
export type Method = Readonly<{
  kind: 'analytical' | 'ccd' | 'fabrik' | 'jacobian' | 'leastSquares' | 'pbd' | 'xpbd'
  model?: 'oneBone' | 'twoBone'
  maxIterations: number
  damping: number
  step: number
  order?: readonly string[]
  lengths?: readonly number[]
  pins?: readonly number[]
  dt?: number
  compliance?: number
  tolerances?: Partial<Record<Rule['unit'], number>>
}>
export type Status = 'converged' | 'stalled' | 'infeasible' | 'exhausted' | 'invalid'
export type Solution<T> = Readonly<{
  value: T
  multipliers?: Values
  status: Status
  method: Method['kind']
  iterations: number
  residuals: readonly Residual[]
  active: string[]
  clamped: string[]
  conflicts: string[]
  cost: number
  rankDeficient: boolean
  stateNext: { revision: string; dt: number; values: Values }
  publishable: boolean
}>
export type Adapter<T> = Readonly<{
  revision?: (initial: T) => string
  validate?: (initial: T, method: Method, rules: readonly Rule[]) => void
  evaluate: (initial: T, values: Values) => { value: T; frames: ConstraintState['frames'] }
  step?: (initial: T, current: T, method: Method) => T
}>
export type Problem<T = Values> = Readonly<{
  space: string
  domain?: 'particles'
  variables: readonly Variable[]
  rules: readonly Rule[]
  initialRevision: string
  dt: number
  adapter?: Adapter<T>
  base?: T
  seed?: Values
}>
/** Declare one bounded degree of freedom. The initial value must be in range and the scale positive. */
function variable(key: string, dof: Dof, bounds: Partial<Omit<Variable, 'key' | 'dof'>> = {}): Variable {
  const {
    min = -Number.MAX_VALUE,
    max = Number.MAX_VALUE,
    initial = 0,
    frame = key,
    scale = 1,
    fixed = false,
  } = bounds
  check(
    key &&
      frame &&
      [min, max, initial, scale].every(Number.isFinite) &&
      min <= initial &&
      initial <= max &&
      scale > 0,
    'solver.variable',
    key,
  )
  return { key, frame, dof, min, max, initial, scale, fixed: fixed || min === max }
}
type Definition<T> = Pick<Problem<T>, 'variables' | 'rules'> & Partial<Problem<T>>
/** Assemble a problem with unique variable owners and up to 128 keyed rules. */
function define(
  space: string,
  parts: Definition<Values> & { adapter?: never; base?: never },
): Problem<Values>
/** Associate a typed state adapter with a bounded set of variables and keyed conditions. */
function define<T>(space: string, parts: Definition<T>): Problem<T>
/** Validate ownership and sort rules by key before evaluation. */
function define<T>(space: string, parts: Definition<T>): Problem<T> {
  const vars = parts.variables.map((v) => variable(v.key, v.dof, v)),
    rules = [...parts.rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  check(
    space && rules.length <= 128 && new Set(rules.map((r) => r.id)).size === rules.length,
    'solver.rules',
  )
  check(
    new Set(vars.map((v) => v.key)).size === vars.length &&
      new Set(vars.map((v) => JSON.stringify([v.frame, v.dof]))).size === vars.length,
    'solver.duplicateOwner',
  )
  check(parts.dt === undefined || (Number.isFinite(parts.dt) && parts.dt >= 0), 'solver.dt')
  for (const r of rules)
    check(
      Number.isSafeInteger(r.tier) &&
        r.tier >= 0 &&
        r.scale > 0 &&
        Number.isFinite(r.scale) &&
        r.weight >= 0 &&
        Number.isFinite(r.weight) &&
        (!r.hard || r.weight === 1) &&
        r.tolerance >= 0 &&
        Number.isFinite(r.tolerance),
      'solver.rule',
      r.id,
    )
  return {
    initialRevision: JSON.stringify([space, vars]),
    dt: 0,
    ...parts,
    space,
    variables: vars,
    rules,
  }
}
function method(kind: Method['kind'], options: Partial<Method> = {}): Method {
  return { kind, maxIterations: 32, damping: 1e-5, step: 1, ...options }
}
/** Set the iteration limit to an integer between one and 32. */
function iterations(n: number, m: Method) {
  check(Number.isSafeInteger(n) && n > 0 && n <= 32, 'solver.iterations')
  return { ...m, maxIterations: n }
}
function weights(r: Rule) {
  return Math.sqrt(r.hard ? 1 : r.weight) / r.scale
}
function initialValues<T>(p: Problem<T>): Values {
  return Object.fromEntries(
    p.variables.map((v) => {
      const x = p.seed?.[v.key] ?? v.initial
      check(
        Number.isFinite(x) && x >= v.min && x <= v.max && (!v.fixed || x === v.initial),
        'solver.initial',
        v.key,
      )
      return [v.key, x]
    }),
  )
}
function evaluate<T>(p: Problem<T>, xs: Values, override?: T) {
  const base = override ?? p.base
  if (p.adapter) check(base !== undefined, 'solver.initial')
  const { value, frames } = p.adapter ? p.adapter.evaluate(base!, xs) : { value: xs as T, frames: {} }
  const residuals = p.rules.map((r) => constraint.residual({ frames, values: xs }, r))
  const vector = residuals.flatMap((r, i) => r.components.map((x) => x * weights(p.rules[i])))
  const cost = vector.reduce((a, b) => a + b * b, 0)
  check(Number.isFinite(cost), 'solver.nonFinite')
  return { value, residuals, vector, cost }
}
/** Estimate the scaled residual Jacobian with bounded finite differences over free variables. */
function jacobian<T>(p: Problem<T>, xs: Values = initialValues(p)) {
  const vars = p.variables.filter((v) => !v.fixed)
  const columns = vars.map((v) => {
    const x = xs[v.key],
      h = v.scale * 1e-6,
      lo = Math.max(v.min, x - h),
      hi = Math.min(v.max, x + h)
    check(hi > lo, 'solver.precision', v.key)
    const a = evaluate(p, { ...xs, [v.key]: lo }).vector,
      b = evaluate(p, { ...xs, [v.key]: hi }).vector
    return a.map((u, i) => (b[i] - u) / (hi - lo))
  })
  return {
    keys: vars.map((v) => v.key),
    rows: evaluate(p, xs).vector.map((_, i) => columns.map((c) => c[i])),
  }
}
// Pivoted elimination on the regularized normal equations. Probe rank before damping.
function eliminate(rows: number[][], lambda: number) {
  const a = rows.map((r, i) => r.map((v, j) => v + (i === j ? lambda * lambda : 0)))
  let deficient = false
  for (let i = 0; i < a.length; i++) {
    let pivot = i
    for (let k = i + 1; k < a.length; k++) if (Math.abs(a[k][i]) > Math.abs(a[pivot][i])) pivot = k
    ;[a[i], a[pivot]] = [a[pivot], a[i]]
    const d = a[i][i]
    if (Math.abs(d) < 1e-14) {
      deficient = true
      continue
    }
    for (let j = i; j <= a.length; j++) a[i][j] /= d
    for (let k = 0; k < a.length; k++)
      if (k !== i) {
        const f = a[k][i]
        for (let j = i; j <= a.length; j++) a[k][j] -= a[i][j] * f
      }
  }
  return { step: a.map((r, i) => (Math.abs(r[i]) < 1e-14 ? 0 : r[a.length])), deficient }
}
// Build one row block per priority. Hard goals always precede soft costs.
// A lower-priority correction lies in the null space of every preceding block.
function tiers(rules: readonly Rule[], residuals: readonly Residual[]) {
  const groups = new Map<number, number[]>()
  let row = 0
  for (const [i, r] of rules.entries()) {
    const id = r.hard ? -1 : r.tier
    const rows = groups.get(id) ?? []
    for (const _ of residuals[i].components) rows.push(row++)
    if (r.active && r.weight > 0) groups.set(id, rows)
  }
  return [...groups].sort(([a], [b]) => a - b).map(([, rows]) => rows)
}
function progress(groups: number[][], before: readonly number[], after: readonly number[]) {
  for (const rows of groups) {
    const a = Math.hypot(...rows.map((i) => before[i])),
      b = Math.hypot(...rows.map((i) => after[i]))
    if (Math.abs(a - b) > 1e-13 * Math.max(1, a, b)) return a - b
  }
  return 0
}
function priorityStep(
  groups: number[][],
  jac: number[][],
  errors: number[],
  n: number,
  damping: number,
) {
  const basis: number[][] = []
  const step = Array<number>(n).fill(0)
  const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i], 0)
  const orthogonal = (x: number[]) => {
    let v = x
    for (const axis of basis) {
      const d = dot(v, axis)
      v = v.map((a, i) => a - d * axis[i])
    }
    return v
  }
  for (const group of groups) {
    const J = group.map((k) => orthogonal(jac[k]))
    const rhs = group.map((k) => errors[k] + dot(jac[k], step))
    const system = step.map((_, i) => [
      ...step.map((_, j) => J.reduce((s, r) => s + r[i] * r[j], 0)),
      -J.reduce((s, r, k) => s + r[i] * rhs[k], 0),
    ])
    const correction = orthogonal(eliminate(system, damping).step)
    for (let i = 0; i < n; i++) step[i] += correction[i]
    for (const row of J) {
      const v = orthogonal(row),
        d = Math.hypot(...v)
      if (d > 1e-9) basis.push(v.map((x) => x / d))
    }
  }
  return { step, deficient: basis.length < n }
}
function conflicts(rules: readonly Rule[]) {
  const hard = rules.filter((r) => r.active && r.hard)
  const result = new Set<string>()
  for (const [i, a] of hard.entries())
    for (const b of hard.slice(i + 1)) {
      if (a.refs[0] !== b.refs[0]) continue
      const distance =
        a.kind === 'scalar' && b.kind === 'scalar'
          ? Math.abs(a.target - b.target)
          : a.kind === 'position' && b.kind === 'position'
            ? Math.hypot(...a.target.map((x, k) => x - b.target[k]))
            : 0
      if (distance > a.tolerance + b.tolerance) {
        result.add(a.id)
        result.add(b.id)
      }
    }
  return [...result]
}
/** Solve a problem without committing its candidate. Check publishability before applying the result. */
function solve<T>(m: Method, problem: Problem<T>): Solution<T> {
  iterations(m.maxIterations, m)
  const p = define(problem.space, {
    ...problem,
    rules: problem.rules.map((r) => ({ ...r, tolerance: m.tolerances?.[r.unit] ?? r.tolerance })),
  })
  if (m.kind === 'pbd' || m.kind === 'xpbd') return project(m, p)
  check(p.domain !== 'particles', 'solver.unsupportedMethod')
  const direct = m.kind === 'analytical' || m.kind === 'ccd' || m.kind === 'fabrik'
  check(
    (direct && p.adapter?.step) ||
      (!p.adapter?.step && (m.kind === 'jacobian' || m.kind === 'leastSquares')),
    'solver.unsupportedMethod',
  )
  if (p.adapter) {
    check(p.base !== undefined, 'solver.initial')
    p.adapter.validate?.(p.base, m, p.rules)
  }
  check(m.step > 0 && m.damping >= 0 && [m.step, m.damping].every(Number.isFinite), 'solver.method')
  const active = p.rules.filter((r) => r.active && (r.hard || r.weight > 0))
  check(!active.some((r) => r.compliance !== undefined), 'solver.unsupportedRule')
  let xs = initialValues(p),
    current = evaluate(p, xs),
    count = 0,
    stale = 0,
    rankDeficient = false
  const groups = tiers(p.rules, current.residuals)
  const vars = p.variables.filter((v) => !v.fixed),
    clamped = new Set<string>()
  const finish = (status: Status, conflicts: string[] = []): Solution<T> => ({
    value: current.value,
    status,
    method: m.kind,
    iterations: count,
    residuals: current.residuals,
    active: active.map((r) => r.id),
    cost: current.cost,
    clamped: [...clamped],
    conflicts,
    rankDeficient,
    publishable: status !== 'infeasible' && current.residuals.every((r) => !r.hard || r.satisfied),
    stateNext: { revision: p.initialRevision, dt: p.dt, values: xs },
  })
  const conflict = conflicts(active)
  if (conflict.length) return finish('infeasible', conflict)
  const satisfied = () => current.residuals.every((r, i) => r.satisfied || !p.rules[i].weight)
  if (satisfied()) return finish('converged')
  while (count < m.maxIterations) {
    count++
    const before = current.vector
    if (direct) {
      const next = p.adapter!.step!(p.base!, current.value, m)
      const candidate = evaluate(p, xs, next)
      if (progress(groups, before, candidate.vector) >= 0) current = candidate
    } else {
      const J = jacobian(p, xs).rows.map((row) => row.map((v, i) => v * vars[i].scale))
      const { step, deficient } = priorityStep(groups, J, current.vector, vars.length, m.damping)
      rankDeficient ||= deficient
      const length = Math.hypot(...step)
      const factor = length > m.step ? m.step / length : 1
      if (length < 1e-10 && current.residuals.every((r) => !r.hard || r.satisfied))
        return finish('converged')
      for (let line = 1; line >= 1 / 128; line /= 2) {
        const next = { ...xs }
        for (const [i, v] of vars.entries()) {
          const x = xs[v.key] + line * factor * step[i] * v.scale
          next[v.key] = Math.min(v.max, Math.max(v.min, x))
          if (next[v.key] !== x) clamped.add(v.key)
        }
        const candidate = evaluate(p, next)
        if (
          progress(groups, before, candidate.vector) > 0 &&
          current.residuals.every((r, i) => !r.hard || !r.satisfied || candidate.residuals[i].satisfied)
        ) {
          current = candidate
          xs = next
          break
        }
      }
    }
    if (satisfied()) return finish('converged')
    stale = progress(groups, before, current.vector) < 1e-7 ? stale + 1 : 0
    if (stale >= 3 || m.kind === 'analytical') return finish('stalled')
  }
  return finish('exhausted')
}
/** Adapt the existing rigid two-link kernel without exposing mutable animation buffers. */
export function solveRigidChain(
  chain: readonly Mat4[],
  pole: Vec3,
  goal: Vec3,
  policy: 'clamp' | 'reject',
) {
  check(
    chain.length === 3 &&
      Math.hypot(...pole) > 0 &&
      pole.every(Number.isFinite) &&
      goal.every(Number.isFinite),
    'animation.chain',
  )
  const f = transforms(3)
  chain.forEach((m, i) => {
    f.positions.set(transform.applyPoint(m, [0, 0, 0]), 3 * i)
    f.rotations.set(quat.fromMatrix(m), 4 * i)
  })
  const n = Math.hypot(...pole)
  const report = solveChain(
    {
      root: 0,
      hinge: 1,
      tip: 2,
      pole: [pole[0] / n, pole[1] / n, pole[2] / n],
      upper: Int32Array.of(0),
      lower: Int32Array.of(1),
      end: Int32Array.of(2),
      path: [],
    },
    f,
    [...goal],
    policy,
    true,
  )!
  return { report, rows: [0, 1, 2].map((i) => atRow(f, i)) }
}
/** Construct and solve independent problems. No solution is committed implicitly. */
export const solver = {
  /** Declare one bounded degree of freedom. The initial value must be in range and the scale positive. */
  variable,
  /** Assemble a problem with unique variable owners and up to 128 keyed rules. */
  define,
  /** Declare distance, contact, bend or volume projections over keyed point masses. Integrate separately. */
  particles,
  /** Set the iteration limit to an integer between one and 32. */
  iterations,
  /** Solve a problem without committing its candidate. Check publishability before applying the result. */
  solve,
  /** Estimate the scaled residual Jacobian with bounded finite differences over free variables. */
  jacobianAt: jacobian,
  /** Normalize a rule by a positive scale in its native units. */
  objective: (metric: number, target: Rule): Rule => {
    check(metric > 0 && Number.isFinite(metric), 'solver.scale')
    return { ...target, scale: metric }
  },
  /** Append conditions and revalidate identifiers and variable ownership. */
  constraints: <T>(rules: readonly Rule[], p: Problem<T>) =>
    define(p.space, { ...p, rules: [...p.rules, ...rules] }),
  /** Bind an initial state and record its model revision for later warm starts. */
  initial: <T>(state: T, p: Problem<T>): Problem<T> => {
    if (p.adapter?.revision) {
      const initialRevision = JSON.stringify([p.space, p.variables, p.adapter.revision(state)])
      check(!p.seed || initialRevision === p.initialRevision, 'solver.warmStart')
      return { ...p, base: state, initialRevision }
    }
    if (p.adapter || p.domain === 'particles') return { ...p, base: state }
    const seed = state as Values
    check(
      p.variables.every((v) => Object.hasOwn(seed, v.key)) &&
        Object.keys(seed).length === p.variables.length,
      'solver.initial',
    )
    const next = { ...p, seed }
    initialValues(next)
    return next
  },
  /** Choose an explicit rigid one- or two-link model for a closed-form reach. */
  analytical: (model: 'oneBone' | 'twoBone' = 'twoBone') => {
    check(model === 'oneBone' || model === 'twoBone', 'solver.unsupportedModel')
    return method('analytical', { model })
  },
  /** Choose cyclic coordinate descent in tip-to-root pivot order. */
  ccd: (order?: readonly string[]) => method('ccd', { order }),
  /** Choose length-preserving passes. Pins start at the root and fix the prefix through the last pinned pivot. */
  fabrik: (lengths?: readonly number[], pins?: readonly number[]) => method('fabrik', { lengths, pins }),
  /** Choose damped Jacobian updates with a positive step limit. */
  jacobian: (step = 1, damping = 1e-4) => method('jacobian', { step, damping }),
  /** Choose least squares with optional nonnegative regularization. */
  leastSquares: (damping = 0) => method('leastSquares', { damping }),
  /** Project particle constraints without compliance for a fixed number of passes. */
  pbd: (passes: number) => iterations(passes, method('pbd')),
  /** Choose compliant particle projection with a positive substep and nonnegative compliance. */
  xpbd: (dt: number, compliance: number) => {
    check(dt > 0 && compliance >= 0 && [dt, compliance].every(Number.isFinite), 'solver.method')
    return method('xpbd', { dt, compliance })
  },
  /** Override stopping tolerances independently by residual unit. */
  tolerance: (tolerances: Method['tolerances'], m: Method) => ({ ...m, tolerances }),
  /** Set regularization for Jacobian or least-squares updates. */
  damping: (damping: number, m: Method) => {
    check(m.kind === 'jacobian' || m.kind === 'leastSquares', 'solver.damping')
    return { ...m, damping }
  },
  /** Reuse a prior variable estimate only when its revision, interval and keys match. */
  warmStart: <T>(cache: Solution<T>['stateNext'], p: Problem<T>): Problem<T> => {
    check(
      p.initialRevision === cache.revision &&
        p.dt === cache.dt &&
        p.variables.every((v) => Object.hasOwn(cache.values, v.key)) &&
        Object.keys(cache.values).length === p.variables.length,
      'solver.warmStart',
    )
    const next = { ...p, seed: cache.values }
    initialValues(next)
    return next
  },
  /** Find the measured error for a named condition in a completed solve. */
  residual: <T>(key: string, s: Solution<T>) => {
    const r = s.residuals.find((r) => r.id === key)
    check(r, 'solver.residual', key)
    return r
  },
  /** Read the termination reason independently of the candidate's publication status. */
  convergence: <T>(s: Solution<T>) => s.status,
  /** Inspect active conditions, conflicts, clamped variables, rank deficiency and residuals. */
  diagnostics: <T>({ active, conflicts, clamped, rankDeficient, status, residuals }: Solution<T>) => ({
    active,
    conflicts,
    clamped,
    rankDeficient,
    status,
    residuals,
  }),
}
