import { EngineFault, issue, type SourcePath } from '../result.js'
import { combine, moveBranch, type Rotation, type Transforms, type Triple } from './rigid.js'

const difference = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const along = (o: Triple, u: Triple, n: number): Triple => [
  o[0] + n * u[0],
  o[1] + n * u[1],
  o[2] + n * u[2],
]
const length = (p: Triple) => Math.hypot(p[0], p[1], p[2])
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
function cross(a: Triple, b: Triple): Triple {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
export function position({ positions: p }: Transforms, row: number): Triple {
  const i = row * 3
  return [p[i], p[i + 1], p[i + 2]]
}
function direction(v: Triple): Triple {
  const scale = Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]))
  const x = v[0] / scale,
    y = v[1] / scale,
    z = v[2] / scale
  const m = Math.hypot(x, y, z)
  return [x / m, y / m, z / m]
}
function perpendicular(n: Triple) {
  const x = Math.abs(n[0]),
    y = Math.abs(n[1]),
    z = Math.abs(n[2])
  const ref: Triple = x <= y && x <= z ? [1, 0, 0] : y <= z ? [0, 1, 0] : [0, 0, 1]
  return direction(cross(n, ref))
}
function bendDirection(n: Triple, pole: Triple, reference: Triple) {
  // A pole exactly on the target axis does not define a plane. Prefer
  // the animated joint's plane, then the least-aligned Cartesian axis.
  let normal = cross(n, pole)
  if (length(normal) < 1e-12) normal = cross(n, reference)
  return length(normal) < 1e-12 ? perpendicular(n) : direction(cross(normal, n))
}
export function swing(from: Triple, to: Triple): Rotation {
  const v = cross(from, to)
  const sine = length(v),
    cosine = dot(from, to)
  if (sine <= Number.EPSILON) {
    if (cosine >= 0) return [0, 0, 0, 1]
    const axis = perpendicular(from)
    return [...axis, 0]
  }
  const half = Math.atan2(sine, cosine) * 0.5
  const factor = Math.sin(half) / sine
  return [v[0] * factor, v[1] * factor, v[2] * factor, Math.cos(half)]
}
export function rotateVector(q: Rotation, v: Triple): Triple {
  const axis: Triple = [q[0], q[1], q[2]]
  const t = cross(axis, v)
  return along(along(v, t, 2 * q[3]), cross(axis, t), 2)
}

export type ChainRows = {
  root: number
  hinge: number
  tip: number
  pole: Triple
  upper: Int32Array
  lower: Int32Array
  end: Int32Array
  path: SourcePath
}
export type ReachState = Readonly<{
  status: 'reached' | 'clamped'
  distance: number
  minimum: number
  maximum: number
  residual: number
}>
function invalid(path: SourcePath, code: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection', path }))
}

/** Intersect the two reach spheres with the bend plane. Scale both lengths
 * before using the cosine rule. The factored altitude avoids subtracting
 * nearly equal squared lengths at full extension. */
export function solveChain(
  chain: ChainRows,
  frame: Transforms,
  goal: Triple,
  policy: 'reject' | 'clamp',
  report: boolean,
): ReachState | undefined {
  const { root, hinge, tip, pole, path } = chain
  const base = position(frame, root),
    middle = position(frame, hinge),
    end = position(frame, tip)
  const upper = difference(middle, base),
    lower = difference(end, middle),
    aim = difference(goal, base)
  const a = length(upper),
    b = length(lower),
    distance = length(aim)
  const minimum = Math.abs(a - b),
    maximum = a + b
  if (!Number.isFinite(maximum) || !Number.isFinite(distance)) invalid(path, 'math.nonFinite')
  if (a === 0 || b === 0) invalid([...path, 'chain', a === 0 ? 'hinge' : 'tip'], 'animation.zeroLength')
  // Link lengths include the rounding of the animated rotations and
  // hypot. Near tangency even a one-ulp error makes a visible sqrt(ulp)
  // bend. Snap the geometry on both sides, keeping the actual goal exact.
  const tolerance = 8 * Number.EPSILON * maximum
  const d =
    distance >= maximum - tolerance ? maximum : distance <= minimum + tolerance ? minimum : distance
  const miss = Math.abs(distance - d)
  const residual = miss > tolerance ? miss : 0
  if (residual > 0 && policy === 'reject')
    throw new EngineFault(
      issue('animation.unreachable', {
        kind: 'rejection',
        path: [...path, 'target'],
        context: { minimum, maximum, distance, residual },
      }),
    )

  const u = direction(upper),
    v = direction(lower)
  // At a coincident goal, unequal links fold toward the original tip.
  // For equal links the pole itself determines the hinge.
  const n = distance ? direction(aim) : minimum ? direction(difference(end, base)) : pole
  const target = residual ? along(base, n, d) : goal
  let next: Triple
  if (!d || (!distance && !residual)) next = along(base, pole, a)
  else if (d === maximum) next = along(base, n, a)
  else if (d === minimum) next = along(base, n, a > b ? a : -a)
  else {
    const scale = Math.max(a, b),
      sum = maximum / scale
    const ratio = (a - b) / d
    const x = (d / scale + ratio * sum) * 0.5 * scale
    const altitude =
      Math.sqrt(((maximum - d) / scale) * (sum + d / scale) * (1 - ratio) * (1 + ratio)) * 0.5 * scale
    next = along(along(base, n, x), bendDirection(n, pole, u), altitude)
  }
  const before = difference(next, base),
    after = difference(target, next)
  if (!length(before) || !length(after)) invalid(path, 'animation.precision')
  const first = swing(u, direction(before))
  const second = combine(swing(rotateVector(first, v), direction(after)), first)
  moveBranch(frame, chain.upper, base, base, first, path)
  moveBranch(frame, chain.lower, middle, next, second, path)
  moveBranch(frame, chain.end, end, target, second, path)
  return report
    ? { status: residual ? 'clamped' : 'reached', minimum, maximum, distance, residual }
    : undefined
}
