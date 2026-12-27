/** Declarative spatial conditions and signed, dimensioned residual vectors. @module */
import {
  quat,
  transform,
  requireSpatial as check,
  type Vec3,
  type Mat4,
  type Plane,
  type Quat,
} from '../spatial/index.js'

export type ConstraintState = Readonly<{
  frames: Readonly<Record<string, Mat4>>
  values: Readonly<Record<string, number>>
}>
type Unit = 'm' | 'rad' | 'm3'
type Equation =
  | { kind: 'axis'; target: Vec3; axis: Vec3 }
  | { kind: 'pole'; target: Vec3 }
  | { kind: 'relativeSwing' | 'relativeTwist'; axis: Vec3; target: readonly [number, number] }
  | { kind: 'balance'; target: readonly Vec3[]; margin: number }
  | { kind: 'mirrorPoint' | 'mirrorRotation'; target: Plane }
  | { kind: 'bend'; target: number }
  | { kind: 'position'; target: Vec3 }
  | { kind: 'rotation'; target: Quat }
  | { kind: 'aim'; axis: Vec3; target: Vec3 }
  | { kind: 'plane'; target: Plane; side: 'equal' | 'above' | 'below' }
  | { kind: 'distance' | 'angle' | 'volume' | 'collision' | 'scalar'; target: number }
  | { kind: 'limit'; target: readonly [number, number] }
  | { kind: 'parentPosition' | 'parentRotation'; target: Mat4 }
  | { kind: 'twist'; axis: Vec3; target: readonly [number, number] }
export type Rule = Readonly<
  Equation & {
    id: string
    refs: readonly string[]
    unit: Unit
    active: boolean
    hard: boolean
    tier: number
    weight: number
    tolerance: number
    scale: number
    compliance?: number
    origin: string
    reason?: string
  }
>
export type Residual = Readonly<{
  id: string
  unit: Unit
  raw: number
  normalized: number
  components: readonly number[]
  satisfied: boolean
  active: boolean
  hard: boolean
  origin: string
}>
function rule(id: string, refs: readonly string[], unit: Unit, equation: Equation): Rule {
  check(id && refs.every(Boolean), 'constraint.key')
  if (typeof equation.target === 'number')
    check(Number.isFinite(equation.target), 'constraint.target', id)
  return {
    ...equation,
    id,
    refs: [...refs],
    unit,
    active: true,
    hard: false,
    tier: 0,
    weight: 1,
    tolerance: 1e-6,
    scale: 1,
    origin: id,
  }
}
/** Target a frame origin at a point in the same metre-based space. */
function position(id: string, key: string, target: Vec3) {
  return rule(id, [key], 'm', {
    kind: 'position',
    target: transform.applyPoint(transform.identity(), target),
  })
}
/** Target a rigid orientation using the shortest rotation error in radians. */
function rotation(id: string, key: string, target: Quat) {
  return rule(id, [key], 'rad', { kind: 'rotation', target: quat.multiply(quat.identity(), target) })
}
/** Maintain a nonnegative separation between two frame origins. */
function distance(id: string, a: string, b: string, target: number) {
  check(target >= 0, 'constraint.length', id)
  return rule(id, [a, b], 'm', { kind: 'distance', target })
}
/** Constrain a point to a plane or one side of it. The normal must be unit length. */
function plane(id: string, key: string, target: Plane, side: 'equal' | 'above' | 'below' = 'equal') {
  check(
    Math.abs(Math.hypot(...target.normal) - 1) <= 1e-8 && Number.isFinite(target.offset),
    'constraint.plane',
    id,
  )
  return rule(id, [key], 'm', { kind: 'plane', target, side })
}
function bounds(lo: number, hi: number): readonly [number, number] {
  check(lo <= hi && [lo, hi].every(Number.isFinite), 'constraint.bounds')
  return [lo, hi]
}
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const origin = (m: Mat4) => transform.applyPoint(m, [0, 0, 0])
function rotationError(a: Quat, b: Quat) {
  return quat.log(quat.multiply(quat.inverse(b), a)).map((x) => 2 * x)
}
const outside = (x: number, [lo, hi]: readonly [number, number]) => x - Math.max(lo, Math.min(hi, x))
function unit(v: Vec3): Vec3 {
  const d = Math.hypot(...v)
  check(d > 1e-12 && Number.isFinite(d), 'constraint.direction')
  return [v[0] / d, v[1] / d, v[2] / d]
}
function projectOff(v: Vec3, n: Vec3): Vec3 {
  const d = dot(v, n)
  return [v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d]
}
/** Target a point by normalized arc length along a polyline with nonzero segments. */
function path(id: string, key: string, points: readonly Vec3[], u: number) {
  check(points.length >= 2 && u >= 0 && u <= 1, 'constraint.path', id)
  const lengths = points.slice(1).map((p, i) => Math.hypot(...sub(p, points[i])))
  check(
    lengths.every((x) => x > 0 && Number.isFinite(x)),
    'constraint.path',
    id,
  )
  let s = u * lengths.reduce((sum, x) => sum + x, 0)
  for (const [i, d] of lengths.entries()) {
    if (s <= d) {
      const a = points[i],
        b = points[i + 1],
        t = s / d
      return position(id, key, [
        a[0] + t * (b[0] - a[0]),
        a[1] + t * (b[1] - a[1]),
        a[2] + t * (b[2] - a[2]),
      ])
    }
    s -= d
  }
  return position(id, key, points.at(-1)!)
}
/** Keep a point inside a convex XZ support polygon with an inward margin. */
function balance(id: string, key: string, support: readonly Vec3[], margin: number) {
  check(support.length >= 3 && Number.isFinite(margin) && margin >= 0, 'constraint.support', id)
  const points = support.map((p) => [p[0], 0, p[2]] as Vec3)
  const turns = points.map(
    (p, i) => cross(sub(points[(i + 1) % points.length], p), sub(points[(i + 2) % points.length], p))[1],
  )
  check(turns.every((t) => t > 0) || turns.every((t) => t < 0), 'constraint.support', id)
  if (turns[0] < 0) points.reverse()
  return rule(id, [key], 'm', { kind: 'balance', target: points, margin })
}
function vector(state: ConstraintState, r: Rule): readonly number[] {
  const frame = (i: number) => {
    const k = r.refs[i]
    check(Object.hasOwn(state.frames, k), 'constraint.frame', r.id, k)
    return state.frames[k]
  }
  const scalar = () => {
    const k = r.refs[0]
    check(
      Object.hasOwn(state.values, k) && Number.isFinite(state.values[k]),
      'constraint.variable',
      r.id,
      k,
    )
    return state.values[k]
  }
  const p = (i: number) => origin(frame(i)),
    q = (i: number) => quat.fromMatrix(frame(i))
  switch (r.kind) {
    case 'axis':
      return projectOff(sub(p(0), r.target), r.axis)
    case 'balance':
      return r.target.map((a, i) => {
        const edge = unit(sub(r.target[(i + 1) % r.target.length], a))
        return Math.min(0, cross(edge, sub(p(0), a))[1] - r.margin)
      })
    case 'relativeSwing':
    case 'relativeTwist': {
      const rel = quat.multiply(quat.inverse(q(0)), q(1))
      if (r.kind === 'relativeSwing') {
        const rotated = quat.rotateVector(rel, r.axis)
        return [
          outside(Math.atan2(Math.hypot(...cross(rotated, r.axis)), dot(rotated, r.axis)), r.target),
        ]
      }
      const v = quat.log(quat.swingTwist(r.axis, rel).twist)
      return [outside(2 * dot(v, r.axis), r.target)]
    }
    case 'pole': {
      const n = unit(sub(p(2), p(0)))
      const a = unit(projectOff(sub(p(1), p(0)), n)),
        b = unit(projectOff(sub(r.target, p(0)), n))
      return [Math.atan2(dot(n, cross(a, b)), dot(a, b))]
    }
    case 'mirrorPoint':
      return sub(p(1), transform.applyPoint(transform.reflect(r.target), p(0)))
    case 'mirrorRotation': {
      const reflection = transform.reflect({ ...r.target, offset: 0 })
      const goal = transform.compose(reflection, transform.compose(frame(0), reflection))
      return rotationError(q(1), quat.fromMatrix(goal))
    }
    case 'bend': {
      const edge = unit(sub(p(1), p(0)))
      const a = unit(cross(edge, sub(p(2), p(0)))),
        b = unit(cross(sub(p(3), p(0)), edge))
      const d = Math.atan2(dot(edge, cross(a, b)), dot(a, b)) - r.target
      return [Math.atan2(Math.sin(d), Math.cos(d))]
    }
    case 'scalar':
      return [scalar() - r.target]
    case 'limit':
      return [outside(scalar(), r.target)]
    case 'position':
      return sub(p(0), r.target)
    case 'rotation':
      return rotationError(q(0), r.target)
    case 'parentPosition':
      return sub(p(1), origin(transform.compose(frame(0), r.target)))
    case 'parentRotation':
      return rotationError(q(1), quat.fromMatrix(transform.compose(frame(0), r.target)))
    case 'distance':
      return [Math.hypot(...sub(p(0), p(1))) - r.target]
    case 'collision':
      return [Math.min(0, Math.hypot(...sub(p(0), p(1))) - r.target)]
    case 'angle':
      return [quat.angle(q(0), q(1)) - r.target]
    case 'volume':
      return [dot(sub(p(1), p(0)), cross(sub(p(2), p(0)), sub(p(3), p(0)))) / 6 - r.target]
    case 'plane': {
      const d = dot(p(0), r.target.normal) - r.target.offset
      return [r.side === 'equal' ? d : r.side === 'above' ? Math.min(d, 0) : Math.max(d, 0)]
    }
    case 'aim': {
      const aim = sub(r.target, p(0)),
        axis = quat.rotateVector(q(0), r.axis)
      check(Math.hypot(...aim) > 0 && Math.hypot(...axis) > 0, 'constraint.aim', r.id)
      return [Math.atan2(Math.hypot(...cross(axis, aim)), dot(axis, aim))]
    }
    case 'twist': {
      const v = quat.log(quat.swingTwist(r.axis, q(0)).twist)
      return [outside((2 * dot(v, r.axis)) / Math.hypot(...r.axis), r.target)]
    }
  }
}
/** Measure signed errors and their normalized magnitude without modifying the state. */
function residual(state: ConstraintState, r: Rule): Residual {
  const components = r.active ? vector(state, r) : []
  const raw = Math.hypot(...components)
  check(Number.isFinite(raw) && r.scale > 0 && Number.isFinite(r.scale), 'constraint.nonFinite', r.id)
  return {
    id: r.id,
    unit: r.unit,
    raw,
    normalized: raw / r.scale,
    components,
    satisfied: raw <= r.tolerance,
    active: r.active,
    hard: r.hard,
    origin: r.origin,
  }
}
function nonnegative(w: number) {
  check(Number.isFinite(w) && w >= 0, 'constraint.range')
  return w
}
/** Create keyed rules. Weights influence only soft costs. */
export const constraint = {
  /** Target a frame origin at a point in the same metre-based space. */
  position,
  /** Target a rigid orientation using the shortest rotation error in radians. */
  rotation,
  /** Maintain a nonnegative separation between two frame origins. */
  distance,
  /** Constrain a point to a plane or one side of it. The normal must be unit length. */
  plane,
  /** Measure signed errors and their normalized magnitude without modifying the state. */
  residual,
  /** Target a point by normalized arc length along a polyline with nonzero segments. */
  path,
  /** Keep a point inside a convex XZ support polygon with an inward margin. */
  balance,
  /** Restrict translation to a line through the supplied origin with a nonzero direction. */
  axis: (id: string, key: string, axis: Vec3, origin: Vec3 = [0, 0, 0]) =>
    rule(id, [key], 'm', { kind: 'axis', axis: unit(axis), target: origin }),
  /** Select the bend plane of a three-joint chain using an off-axis target. */
  pole: (id: string, chain: readonly [string, string, string], target: Vec3) =>
    rule(id, chain, 'rad', { kind: 'pole', target }),
  /** Join two origins and restrict relative rotation to one axis and its allowed interval. */
  hinge: (id: string, a: string, b: string, axis: Vec3, range: readonly [number, number]) => [
    distance(id + '.anchor', a, b, 0),
    rule(id + '.swing', [a, b], 'rad', { kind: 'relativeSwing', axis: unit(axis), target: [0, 0] }),
    rule(id + '.twist', [a, b], 'rad', {
      kind: 'relativeTwist',
      axis: unit(axis),
      target: bounds(...range),
    }),
  ],
  /** Join two origins and bound relative swing by a cone angle in radians. */
  ballSocket: (id: string, a: string, b: string, cone: number, axis: Vec3 = [0, 1, 0]) => [
    distance(id + '.anchor', a, b, 0),
    rule(id + '.cone', [a, b], 'rad', {
      kind: 'relativeSwing',
      axis: unit(axis),
      target: bounds(0, cone),
    }),
  ],
  /** Preserve a signed dihedral angle. The first two keys form the shared edge. */
  bend: (id: string, faces: readonly [string, string, string, string], target: number) =>
    rule(id, faces, 'rad', { kind: 'bend', target }),
  /** Create paired point and rotation goals mirrored across a plane. */
  symmetry: (id: string, pairs: readonly (readonly [string, string])[], target: Plane) =>
    pairs.flatMap((pair, i) => [
      rule(id + '.' + i + '.point', pair, 'm', { kind: 'mirrorPoint', target }),
      rule(id + '.' + i + '.rotation', pair, 'rad', { kind: 'mirrorRotation', target }),
    ]),
  /** Target a named scalar degree of freedom in its declared unit. */
  scalar: (id: string, key: string, target: number, unit: Unit = 'm') =>
    rule(id, [key], unit, { kind: 'scalar', target }),
  /** Split a rigid target into separately measurable position and orientation conditions. */
  transform: (id: string, key: string, m: Mat4) => [
    position(id + '.position', key, origin(m)),
    rotation(id + '.rotation', key, quat.fromMatrix(m)),
  ],
  /** Follow a parent's offset transform without changing the joint hierarchy. */
  parent: (id: string, parent: string, offset: Mat4, child: string) => [
    rule(id + '.position', [parent, child], 'm', { kind: 'parentPosition', target: offset }),
    rule(id + '.rotation', [parent, child], 'rad', { kind: 'parentRotation', target: offset }),
  ],
  /** Maintain a shortest relative angle in radians between two rigid frames. */
  angle: (id: string, a: string, b: string, target: number) =>
    rule(id, [a, b], 'rad', { kind: 'angle', target }),
  /** Aim a local axis at a target distinct from the frame origin. */
  aim: (id: string, key: string, axis: Vec3, target: Vec3) =>
    rule(id, [key], 'rad', { kind: 'aim', axis, target }),
  /** Measure only violations outside an ordered scalar interval. */
  limit: (id: string, key: string, min: number, max: number, unit: Unit = 'rad') =>
    rule(id, [key], unit, { kind: 'limit', target: bounds(min, max) }),
  /** Restrict axial twist to an ordered range in radians. */
  twist: (id: string, key: string, axis: Vec3, min: number, max: number) =>
    rule(id, [key], 'rad', { kind: 'twist', axis, target: bounds(min, max) }),
  /** Require a minimum distance between two point centres. Only penetration contributes error. */
  collision: (id: string, a: string, b: string, thickness: number) =>
    rule(id, [a, b], 'm', { kind: 'collision', target: nonnegative(thickness) }),
  /** Preserve the signed volume of an ordered tetrahedron in cubic metres. */
  volume: (id: string, keys: readonly [string, string, string, string], target: number) =>
    rule(id, keys, 'm3', { kind: 'volume', target }),
  /** Target an edge length ratio and normalize its error by the rest length. */
  stretch: (id: string, a: string, b: string, length: number, ratio: number) => {
    check(length > 0 && Number.isFinite(length), 'constraint.length', id)
    return { ...distance(id, a, b, length * ratio), scale: length }
  },
  /** Keep a point above an offset plane using the supplied clearance. */
  surface: (id: string, key: string, surface: Plane, gap: number) =>
    plane(id, key, { ...surface, offset: surface.offset + gap }, 'above'),
  /** Scale the cost of a soft goal by a nonnegative weight. */
  weight: (weight: number, r: Rule): Rule => {
    check(!r.hard, 'constraint.hardWeight', r.id)
    return { ...r, weight: nonnegative(weight) }
  },
  /** Require a unit-weight rule to meet its tolerance before publication. */
  hard: (r: Rule): Rule => {
    check(r.weight === 1, 'constraint.hardWeight', r.id)
    return { ...r, hard: true }
  },
  /** Assign a nonnegative priority tier. Lower tiers are optimized first. */
  priority: (tier: number, r: Rule): Rule => {
    check(Number.isSafeInteger(tier) && tier >= 0, 'constraint.tier')
    return { ...r, tier }
  },
  /** Set a nonnegative acceptance tolerance in the condition's native unit. */
  tolerance: (tolerance: number, r: Rule): Rule => ({ ...r, tolerance: nonnegative(tolerance) }),
  /** Set nonnegative compliance for an XPBD distance constraint. */
  compliance: (compliance: number, r: Rule): Rule => ({ ...r, compliance: nonnegative(compliance) }),
  /** Enable or disable a rule while retaining the reason for exclusion. */
  enable: (active: boolean, r: Rule, reason = 'disabled'): Rule => {
    check(active || reason.trim().length > 0, 'constraint.reason', r.id)
    const { reason: _previous, ...rule } = r
    return active ? { ...rule, active } : { ...rule, active, reason }
  },
}
