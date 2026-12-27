/** Assemble pose constraints and solve independent chains or shared degrees of freedom. @module */
import { joint } from '@everlight/articulation'
import { pose, type LocalPose, type ResolvedPose } from '@everlight/pose'
import { constraint, type Rule } from 'everlight-engine/constraints'
import { solver, type Problem, type Variable, type Method } from 'everlight-engine/solver'
import { quat, transform, requireSpatial as check, type Vec3, type Quat } from 'everlight-engine/spatial'

const zero: Vec3 = [0, 0, 0]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const length = (a: Vec3) => Math.hypot(...a)
const offset = (a: Vec3, v: Vec3, k: number): Vec3 => [a[0] + v[0] * k, a[1] + v[1] * k, a[2] + v[2] * k]
function point(key: string, g: ResolvedPose) {
  return transform.applyPoint(pose.at(key, g), zero)
}
function positions(keys: readonly string[], l: LocalPose, resolved?: ResolvedPose) {
  check(keys.length >= 2, 'animation.chain')
  const g = resolved ?? pose.forward(l)
  const points: Vec3[] = []
  for (const [i, k] of keys.entries()) {
    check(
      !joint.get(k, l.skeleton).virtual && (!i || joint.parent(k, l.skeleton) === keys[i - 1]),
      'animation.chain',
      k,
    )
    quat.fromMatrix(pose.at(k, g))
    points.push(point(k, g))
    if (i) check(length(sub(points[i], points[i - 1])) > 0, 'animation.zeroLength', k)
  }
  for (const a of joint.ancestors(keys[0], l.skeleton)) quat.fromMatrix(pose.at(a, g))
  return points
}
/** Measure the unconstrained reach interval of a connected rigid chain. Joint limits are excluded. */
function reachability(keys: readonly string[], goal: Vec3, l: LocalPose) {
  check(goal.every(Number.isFinite), 'animation.target')
  const points = positions(keys, l)
  const lengths = points.slice(1).map((v, i) => length(sub(v, points[i])))
  const maximum = lengths.reduce((a, b) => a + b, 0),
    minimum = Math.max(0, 2 * Math.max(...lengths) - maximum)
  const distance = length(sub(goal, points[0]))
  return {
    minimum,
    maximum,
    distance,
    residual: Math.max(0, minimum - distance, distance - maximum),
    lengths,
    limitsIncluded: false,
  }
}
function setRotation(key: string, rotation: Quat, g: ResolvedPose, l: LocalPose) {
  const p = joint.parent(key, l.skeleton)
  const local =
    p === null ? rotation : quat.multiply(quat.inverse(quat.fromMatrix(pose.at(p, g))), rotation)
  return pose.set(key, { ...pose.get(key, l), rotation: local }, l)
}
/** Solve a rigid two-link reach and retain the requested and achieved endpoints. */
const reach = pose.reachWithReport
function revision(l: LocalPose) {
  return JSON.stringify([l.skeleton.space, l.skeleton.revision, l.skeleton.signature])
}
function align(key: string, from: Vec3, to: Vec3, l: LocalPose, g: ResolvedPose) {
  if (!length(from) || !length(to)) return l
  const q = quat.fromMatrix(pose.at(key, g))
  const fallback: Vec3 = Math.abs(from[0]) < 0.9 * length(from) ? [1, 0, 0] : [0, 1, 0]
  return setRotation(key, quat.multiply(quat.fromTo(from, to, fallback), q), g, l)
}
function step(
  keys: readonly string[],
  goal: Vec3,
  method: Method,
  l: LocalPose,
  pole: Vec3,
  policy: 'clamp' | 'reject',
) {
  if (method.kind === 'analytical' && method.model === 'oneBone') {
    const g = pose.forward(l)
    const [a, b] = positions(keys, l, g)
    return align(keys[0], sub(b, a), sub(goal, a), l, g)
  }
  if (method.kind === 'analytical') return reach(keys, goal, pole, policy, l).value
  if (method.kind === 'fabrik' && method.pins?.length) keys = keys.slice(method.pins.at(-1)!)
  const last = keys.length - 1
  // An alignment consumes the same global transforms as its pivot calculation.
  // Refresh only after the local pose has actually changed.
  let resolved = pose.forward(l)
  let pts = positions(keys, l, resolved)
  // A straight arm aiming back down its axis has no preferred bend plane.
  // Seed one off-axis pivot from the pole before the ordinary iterative pass.
  const aim = sub(goal, pts[0]),
    d = length(aim)
  if (last > 1 && d > 1e-12 && d < length(sub(pts[last], pts[0])) - 1e-10) {
    const n = offset(zero, aim, 1 / d)
    const reject = (v: Vec3) => offset(v, n, -(v[0] * n[0] + v[1] * n[1] + v[2] * n[2]))
    if (pts.every((p) => length(reject(sub(p, pts[0]))) < 1e-10)) {
      let side = reject(pole)
      if (length(side) < 1e-10) side = reject(Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])
      const seed = offset(n, side, Math.sqrt(3) / length(side))
      l = align(keys[0], sub(pts[1], pts[0]), seed, l, resolved)
      resolved = pose.forward(l)
      pts = positions(keys, l, resolved)
    }
  }
  if (method.kind === 'ccd') {
    const order = keys.slice(0, -1).reverse()
    for (const [i, k] of order.entries()) {
      const g = i ? pose.forward(l) : resolved,
        o = point(k, g)
      l = align(k, sub(point(keys[last], g), o), sub(goal, o), l, g)
    }
    return l
  }
  const lengths = pts.slice(1).map((v, i) => length(sub(v, pts[i])))
  const original = [...pts]
  function project(i: number, j: number) {
    let v = sub(pts[j], pts[i])
    if (!length(v)) v = sub(original[j], original[i])
    pts[j] = offset(pts[i], v, lengths[Math.min(i, j)] / length(v))
  }
  pts[last] = goal
  for (let i = last; i > 0; i--) project(i, i - 1)
  pts[0] = original[0]
  for (let i = 0; i < last; i++) {
    project(i, i + 1)
    const g = i ? pose.forward(l) : resolved
    l = align(keys[i], sub(point(keys[i + 1], g), point(keys[i], g)), sub(pts[i + 1], pts[i]), l, g)
  }
  return l
}
/** Read the last key of a chain containing at least two distinct joints. */
function endEffector(keys: readonly string[]) {
  check(keys.length >= 2 && new Set(keys).size === keys.length, 'animation.chain')
  return keys[keys.length - 1]
}
/** Build an independent reach with an optional end-frame rotation goal. */
function chain(
  keys: readonly string[],
  goals: readonly Rule[],
  pole: Vec3 = [0, 1, 0],
  policy: 'clamp' | 'reject' = 'clamp',
): Problem<LocalPose> {
  const tip = endEffector(keys)
  const goal = goals.find((r) => r.kind === 'position'),
    orient = goals.find((r) => r.kind === 'rotation')
  check(
    goal?.kind === 'position' &&
      goals.length === (orient ? 2 : 1) &&
      goals.every((r) => r.refs[0] === tip),
    'solver.chainGoal',
  )
  check(pole.every(Number.isFinite) && length(pole) > 0, 'animation.pole')
  return solver.define<LocalPose>('chain', {
    variables: [],
    rules: goals,
    adapter: {
      revision,
      validate: (l, method, rules) => {
        check(rules.length === goals.length, 'solver.chainGoal')
        let result = reachability(keys, goal.target, l)
        if (method.kind === 'analytical') {
          check(keys.length === (method.model === 'oneBone' ? 2 : 3), 'animation.chain')
        } else if (method.kind === 'ccd') {
          const order = keys.slice(0, -1).reverse()
          check(
            !method.order ||
              (method.order.length === order.length &&
                order.every((key, i) => method.order![i] === key)),
            'solver.order',
          )
        } else {
          check(
            method.kind === 'fabrik' &&
              (!method.pins?.length ||
                (method.pins[0] === 0 &&
                  method.pins.every(
                    (i, j) =>
                      Number.isInteger(i) && i < keys.length - 1 && (!j || i > method.pins![j - 1]),
                  ))),
            'solver.pins',
          )
          check(
            !method.lengths ||
              (method.lengths.length === result.lengths.length &&
                result.lengths.every((v, i) => Math.abs(v - method.lengths![i]) <= 1e-8)),
            'solver.lengths',
          )
          if (method.pins?.length) result = reachability(keys.slice(method.pins.at(-1)!), goal.target, l)
        }
        if (policy === 'reject' && goal.active && goal.weight > 0)
          check(result.residual <= 8 * Number.EPSILON * result.maximum, 'animation.unreachable')
      },
      evaluate: (l) => {
        const resolved = pose.forward(l)
        positions(keys, l, resolved)
        return { value: l, frames: resolved.globals }
      },
      step: (_, l, m) => {
        const reached = goal.active && goal.weight > 0 ? step(keys, goal.target, m, l, pole, policy) : l
        return orient?.kind === 'rotation' && orient.active && orient.weight > 0
          ? setRotation(tip, orient.target, pose.forward(reached), reached)
          : reached
      },
    },
  })
}
/** Build one coupled pose problem with unique axes shared across all goals. */
function fullBody(
  variables: readonly Variable[],
  goals: readonly Rule[],
  limits: readonly Rule[] = [],
): Problem<LocalPose> {
  return solver.define<LocalPose>('body', {
    variables,
    rules: [...goals, ...limits],
    adapter: {
      revision,
      evaluate: (l, values) => {
        let value = l
        for (const v of variables) {
          const key = v.frame,
            x = values[v.key]
          check(!joint.get(key, l.skeleton).virtual && v.dof !== 'scalar', 'solver.dof', key)
          const t = pose.get(key, value),
            axis: Vec3 = v.dof.endsWith('x') ? [1, 0, 0] : v.dof.endsWith('y') ? [0, 1, 0] : [0, 0, 1]
          value = pose.set(
            key,
            v.dof[0] === 't'
              ? { ...t, translation: offset(t.translation, axis, x) }
              : { ...t, rotation: quat.multiply(t.rotation, quat.fromAxisAngle(axis, x)) },
            value,
          )
        }
        return { value, frames: pose.forward(value).globals }
      },
    },
  })
}
type Matrix = readonly (readonly number[])[]
/** Multiply a Jacobian by a matching vector of joint rates. */
function velocity(J: Matrix, rates: readonly number[]) {
  return J.map((row) => {
    check(row.length === rates.length, 'kinematics.dimension')
    const x = row.reduce((a, v, i) => a + v * rates[i], 0)
    check(Number.isFinite(x), 'math.nonFinite')
    return x
  })
}
/** Transport a frame along a polyline and distribute any closing twist by arc length.
 * Closed paths must repeat the first point and provide at least three nonzero chords. */
function spline(
  keys: readonly string[],
  points: readonly Vec3[],
  up: Vec3,
  l: LocalPose,
  options: { closed?: boolean } = {},
) {
  const closed = options.closed ?? false
  check(
    points.length >= 2 && length(sub(points[0], points.at(-1)!)) <= 1e-10 === closed,
    'kinematics.spline',
  )
  if (closed) check(points.length >= 4 && keys.length >= 4, 'kinematics.spline')
  const joints = positions(keys, l)
  const arc = [0]
  for (let i = 1; i < joints.length; i++) arc.push(arc[i - 1] + length(sub(joints[i], joints[i - 1])))
  const targets = keys.map((k, i) => constraint.path('spline.' + i, k, points, arc[i] / arc.at(-1)!))
  const samples = targets.map((r) => {
    check(r.kind === 'position', 'kinematics.spline')
    return r.target
  })
  const variables: Variable[] = [],
    rules: Rule[] = [...targets]
  let value = l,
    transported = up
  let previous: Vec3 | undefined
  function normalized(v: Vec3): Vec3 {
    const d = length(v)
    check(d > 1e-10, 'kinematics.tangent')
    return [v[0] / d, v[1] / d, v[2] / d]
  }
  const frames: Quat[] = [],
    tangents: Vec3[] = []
  for (let i = 0; i < keys.length - 1; i++) {
    const tangent = normalized(sub(samples[i + 1], samples[i]))
    if (previous) transported = quat.rotateVector(quat.fromTo(previous, tangent), transported)
    const world = quat.fromMatrix(transform.lookAt(zero, tangent, transported))
    transported = quat.rotateVector(world, [0, 1, 0])
    previous = tangent
    tangents.push(tangent)
    frames.push(world)
  }
  // Parallel transport around a non-planar loop can return a rotated up vector.
  // Compare in the initial tangent frame and spread the shortest closing rotation.
  let correction = 0
  if (closed) {
    const last = quat.multiply(quat.fromTo(tangents.at(-1)!, tangents[0]), frames.at(-1)!)
    const error = quat.multiply(quat.inverse(last), frames[0])
    correction = 2 * quat.log(error)[2]
  }
  const rotations: Quat[] = []
  for (let i = 0; i < frames.length; i++) {
    const world = quat.multiply(
      quat.fromAxisAngle(tangents[i], (correction * arc[i]) / arc.at(-1)!),
      frames[i],
    )
    const axis = normalized(pose.get(keys[i + 1], l).translation)
    const local = quat.fromMatrix(
      transform.lookAt(zero, axis, Math.abs(axis[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0]),
    )
    rotations.push(quat.multiply(world, quat.inverse(local)))
  }
  if (closed) rotations.push(rotations[0])
  for (const [i, rotation] of rotations.entries()) {
    const key = keys[i]
    value = setRotation(key, rotation, pose.forward(value), value)
    rules.push(constraint.priority(1, constraint.rotation('spline.orientation.' + i, key, rotation)))
    for (const dof of ['rx', 'ry', 'rz'] as const)
      variables.push(solver.variable(key + '.' + dof, dof, { frame: key }))
  }
  if (closed)
    rules.push(
      ...constraint
        .parent('spline.closure', keys[0], transform.identity(), keys.at(-1)!)
        .map(constraint.hard),
    )
  return solver.initial(value, fullBody(variables, rules))
}
/** Link named joints to solver variables. Translations and rotations are offsets from the initial pose. */
export const kinematics = {
  /** Resolve a local pose with the same parent-first accumulation used by pose evaluation. */
  forward: pose.forward,
  /** Solve a rigid two-link reach and return the achieved endpoint and residual. */
  reach,
  /** Measure the unconstrained reach interval of a connected rigid chain. Joint limits are excluded. */
  reachability,
  /** Build a rigid reach problem with a tip point and an optional tip orientation. */
  chain,
  /** Build one coupled pose problem with unique axes shared across all goals. */
  fullBody,
  /** Read the last key of a chain containing at least two distinct joints. */
  endEffector,
  /** Multiply a Jacobian by a matching vector of joint rates. */
  velocity,
  /** Seed an open or explicitly closed polyline using rest arc lengths and transported frames. */
  spline,
  /** Describe a three-key limb and a nonzero bend direction. */
  twoBone: (keys: readonly string[], pole: Vec3) => {
    check(keys.length === 3 && length(pole) > 0, 'animation.chain')
    return { keys, pole, end: endEffector(keys) }
  },
  /** Solve an initialized pose problem with the selected compatible method. */
  inverse: (problem: Problem<LocalPose>, method: Method) => solver.solve(method, problem),
  /** Differentiate normalized constraint residuals with respect to the supplied free axes. */
  jacobian: (l: LocalPose, variables: readonly Variable[], rules: readonly Rule[]) =>
    solver.jacobianAt(solver.initial(l, fullBody(variables, rules))),
  /** Combine joint acceleration and the time derivative of the Jacobian. */
  acceleration: (J: Matrix, Jdot: Matrix, rates: readonly number[], accel: readonly number[]) => {
    check(J.length === Jdot.length, 'kinematics.dimension')
    const b = velocity(Jdot, rates)
    return velocity(J, accel).map((x, i) => x + b[i])
  },
  /** Compute the barycentre of resolved joint origins using nonnegative masses with positive total. */
  centerOfMass: (masses: Readonly<Record<string, number>>, g: ResolvedPose) => {
    let sum = 0,
      c = zero
    for (const [k, m] of Object.entries(masses)) {
      check(m >= 0 && Number.isFinite(m), 'kinematics.mass', k)
      sum += m
      c = offset(c, point(k, g), m)
    }
    check(sum > 0 && Number.isFinite(sum), 'kinematics.mass')
    return offset(zero, c, 1 / sum)
  },
  /** Approximate a chain's reachable region from explicit pose samples and report sample count. */
  workspace: (keys: readonly string[], samples: readonly LocalPose[]) => {
    check(samples.length, 'kinematics.samples')
    return {
      points: samples.map((l) => positions(keys, l).at(-1)!),
      resolution: samples.length,
      approximate: true,
    }
  },
  /** Recheck the final endpoint against its lock and reject a stale contact. */
  validateContact: (key: string, target: Vec3, tolerance: number, l: LocalPose) => {
    const r = constraint.residual(
      { frames: pose.forward(l).globals, values: {} },
      constraint.tolerance(tolerance, constraint.position('contact', key, target)),
    )
    check(r.satisfied, 'animation.staleContact', key)
    return r
  },
}
