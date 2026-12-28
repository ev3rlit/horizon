import { curve as scalar } from '../curves/index.js'
import {
  add,
  cross,
  dot,
  mul,
  reject,
  sub,
  unit,
  vector,
  type Vector as V,
  type Vectors,
} from '../geometry/affine.js'

export function check(ok: unknown, code = 'curve.invalid'): asserts ok {
  if (!ok) reject(code)
}
export function parameter(t: number) {
  check(Number.isFinite(t) && t >= 0 && t <= 1, 'curve.parameter')
  return t
}
export function segments(count: number) {
  check(Number.isSafeInteger(count) && count > 0 && count <= 4096, 'curve.segments')
  return count
}
export function positive(x: number) {
  check(x > 0 && Number.isFinite(x), 'curve.positive')
  return x
}
export const mix = (a: V, b: V, t: number) => add(mul(a, 1 - t), mul(b, t))
export const gap = (a: V, b: V) => Math.hypot(...sub(a, b))
export type SplineAxis = Readonly<{ degree: number; knots: V }>
export function axis(n: number, degree: number, knots: V): SplineAxis {
  check(
    Number.isSafeInteger(degree) && degree >= 1 && degree < n && degree <= 32 && n <= 4096,
    'curve.degree',
  )
  check(
    knots.length === n + degree + 1 &&
      knots.every((k, i) => Number.isFinite(k) && (!i || k >= knots[i - 1])),
    'curve.knots',
  )
  const a = knots[degree],
    b = knots[n]
  check(a === knots[0] && b === knots.at(-1) && b > a && Number.isFinite(b - a), 'curve.knots')
  // Clamped knots with at most degree coincident internal knots keep curves connected.
  for (let i = 1; i < n; i++) check(knots[i] < knots[i + degree], 'curve.knots')
  return { degree, knots: knots.map((k) => (k - a) / (b - a)) }
}
export function bernstein(n: number): SplineAxis {
  check(n >= 2 && n <= 33, 'curve.degree')
  return axis(n, n - 1, [...Array(n).fill(0), ...Array(n).fill(1)])
}

// Cox–de Boor recurrence with its first and second derivatives. Only degree+1
// controls contribute. Repeated knots select the right span except at t=1.
export function basis({ degree, knots }: SplineAxis, t: number) {
  check(
    Number.isInteger(degree) &&
      degree >= 1 &&
      degree <= 32 &&
      knots.length <= 4129 &&
      knots.length >= 2 * (degree + 1),
    'curve.degree',
  )
  let span = degree,
    high = knots.length - degree - 1
  while (high > span + 1) {
    const mid = (span + high) >>> 1
    if (knots[mid] <= t) span = mid
    else high = mid
  }
  const weights = [{ i: span, p: 1, d: 0, dd: 0 }]
  for (let k = 1; k <= degree; k++) {
    let p = 0,
      d = 0,
      dd = 0
    for (const w of weights) {
      const inv = 1 / (knots[w.i + k] - knots[w.i])
      const x = (t - knots[w.i]) * inv
      const a = x * w.p,
        b = x * w.d + inv * w.p,
        c = x * w.dd + 2 * inv * w.d
      w.i--
      w.p = p + w.p - a
      w.d = d + w.d - b
      w.dd = dd + w.dd - c
      p = a
      d = b
      dd = c
    }
    weights.push({ i: span, p, d, dd })
  }
  return weights
}
export type Jet = { p: V; d: V; dd: V }
export type Curve3 =
  | { curve: 'spline'; controls: Vectors; weights: V; axis: SplineAxis }
  | { curve: 'arc'; center: V; x: V; y: V; start: number; sweep: number }
  | { curve: 'range'; source: Curve3; from: number; to: number }
  | { curve: 'join'; pieces: readonly Curve3[] }
  | { curve: 'offset'; source: Curve3; plane: V; distance: number }

export function spline(points: Vectors, weights: V, a: SplineAxis): Curve3 {
  check(
    points.length === weights.length && weights.every((w) => w > 0 && Number.isFinite(w)),
    'curve.weights',
  )
  return { curve: 'spline', controls: points.map((p) => vector(p)), weights: [...weights], axis: a }
}
export function bezier(points: Vectors): Curve3 {
  return spline(
    points,
    points.map(() => 1),
    bernstein(points.length),
  )
}
export function catmull(points: Vectors): Curve3 {
  check(points.length >= 2 && points.length <= 1024, 'curve.count')
  const p = points.map((q) => vector(q))
  // The engine's scalar Catmull-Rom contract sets a one-sided tangent at the ends.
  const axes = [0, 1, 2].map((j) => scalar.catmullRom(p.map((v, x) => ({ x, y: v[j] }))))
  const slope = (i: number) => axes.map((c) => c.keys[i].outSlope! / 3)
  return {
    curve: 'join',
    pieces: p.slice(1).map((b, i) => bezier([p[i], add(p[i], slope(i)), sub(b, slope(i + 1)), b])),
  }
}
export function arc(center: V, radius: number, start: number, end: number, normal: V): Curve3 {
  positive(radius)
  check([start, end, end - start].every(Number.isFinite) && start !== end, 'curve.arc')
  const n = unit(vector(normal))
  const ref = Math.abs(n[0]) < 0.99 ? [1, 0, 0] : [0, 1, 0]
  const x = mul(unit(sub(ref, mul(n, dot(n, ref)))), radius)
  return { curve: 'arc', center: vector(center), x, y: cross(n, x), start, sweep: end - start }
}
export function fillet(a: V, corner: V, b: V, radius: number): Curve3 {
  positive(radius)
  const middle = vector(corner)
  const l = sub(vector(a), middle),
    r = sub(vector(b), middle)
  const from = unit(l),
    to = unit(r)
  const sweep = Math.acos(-Math.max(-1, Math.min(1, dot(from, to))))
  const inset = radius * Math.tan(sweep / 2)
  check(sweep > 1e-10 && inset <= Math.min(Math.hypot(...l), Math.hypot(...r)) + 1e-12, 'curve.fillet')
  const y = mul(from, -radius)
  const x = mul(unit(cross(unit(cross(y, to)), y)), -radius)
  return { curve: 'arc', center: sub(add(middle, mul(from, inset)), x), x, y, start: 0, sweep }
}

export function interval(c: Curve3, from: number, to: number): Curve3 {
  check(parameter(from) !== parameter(to), 'curve.range')
  return { curve: 'range', source: c, from, to }
}
export function join(pieces: readonly Curve3[], tolerance: number): Curve3 {
  check(
    pieces.length > 0 && pieces.length <= 4096 && Number.isFinite(tolerance) && tolerance >= 0,
    'curve.join',
  )
  for (let i = 1; i < pieces.length; i++)
    check(gap(point(pieces[i - 1], 1), point(pieces[i], 0)) <= tolerance, 'curve.disconnected')
  return { curve: 'join', pieces: [...pieces] }
}

// Endpoint-safe second-order differences for derived surfaces and offset curves.
// Use inward samples at boundaries rather than evaluating outside the source.
export function difference(at: (x: number) => V, t: number): Jet {
  const p = at(t),
    h = 1e-4
  if (t >= h && t <= 1 - h) {
    const l = at(t - h),
      r = at(t + h)
    return { p, d: mul(sub(r, l), 1 / (2 * h)), dd: mul(add(sub(r, p), sub(l, p)), 1 / (h * h)) }
  }
  const s = t < h ? h : -h
  const a = sub(at(t + s), p),
    b = sub(at(t + 2 * s), p),
    c = sub(at(t + 3 * s), p)
  return {
    p,
    d: mul(sub(mul(a, 4), b), 1 / (2 * s)),
    dd: mul(sub(sub(mul(b, 4), mul(a, 5)), c), 1 / (s * s)),
  }
}
function shifted(c: Extract<Curve3, { curve: 'offset' }>, t: number, depth: number): V {
  // Each derivative of an offset samples its parent at up to four parameters.
  check(depth < 4, 'curve.offsetDepth')
  const { p, d } = jet(c.source, t, depth + 1)
  return vector(add(p, mul(unit(cross(c.plane, d)), c.distance)))
}
export function jet(c: Curve3, t: number, depth = 0): Jet {
  parameter(t)
  switch (c.curve) {
    case 'spline': {
      const a = [0, 0, 0],
        b = [0, 0, 0],
        e = [0, 0, 0]
      let w = 0,
        dw = 0,
        ddw = 0
      for (const { i, p, d, dd } of basis(c.axis, t)) {
        const q = c.weights[i],
          v = c.controls[i]
        w += p * q
        dw += d * q
        ddw += dd * q
        for (let j = 0; j < 3; j++) {
          a[j] += p * q * v[j]
          b[j] += d * q * v[j]
          e[j] += dd * q * v[j]
        }
      }
      const p = mul(a, 1 / positive(w)),
        d = mul(sub(b, mul(p, dw)), 1 / w)
      return {
        p: vector(p),
        d: vector(d),
        dd: vector(mul(sub(sub(e, mul(p, ddw)), mul(d, 2 * dw)), 1 / w)),
      }
    }
    case 'arc': {
      const a = c.start + t * c.sweep,
        x = Math.cos(a),
        y = Math.sin(a)
      const v = add(mul(c.x, x), mul(c.y, y))
      return {
        p: vector(add(c.center, v)),
        d: mul(sub(mul(c.y, x), mul(c.x, y)), c.sweep),
        dd: mul(v, -(c.sweep ** 2)),
      }
    }
    case 'join':
    case 'range': {
      const n = c.curve === 'join' ? c.pieces.length : c.to - c.from
      const index = Math.min(Math.floor(t * n), n - 1)
      const j =
        c.curve === 'join'
          ? jet(c.pieces[index], t * n - index, depth)
          : jet(c.source, (1 - t) * c.from + t * c.to, depth)
      return { p: j.p, d: mul(j.d, n), dd: mul(j.dd, n * n) }
    }
    case 'offset':
      return difference((u) => shifted(c, u, depth), t)
    default:
      return reject('curve.kind')
  }
}
export function point(c: Curve3, t: number): V {
  return c.curve === 'offset' ? shifted(c, parameter(t), 0) : jet(c, t).p
}
export function breaks(c: Curve3): number[] {
  switch (c.curve) {
    case 'spline':
      return [...new Set(c.axis.knots)]
    case 'offset':
      return breaks(c.source)
    case 'range':
      return [
        0,
        ...breaks(c.source)
          .map((k) => (k - c.from) / (c.to - c.from))
          .filter((k) => k > 0 && k < 1)
          .sort((a, b) => a - b),
        1,
      ]
    case 'join':
      return [
        0,
        ...c.pieces.flatMap((s, i) =>
          breaks(s)
            .slice(1)
            .map((k) => (i + k) / c.pieces.length),
        ),
      ]
    case 'arc':
      return [0, 1]
    default:
      return reject('curve.kind')
  }
}

// Integrate speed per span, splitting until successive Gauss-Legendre estimates agree.
function measure(c: Curve3) {
  let total = 0,
    visits = 0
  const spans: { a: number; b: number; offset: number; length: number }[] = []
  const nodes = [0, 0.5384693101056831, 0.906179845938664]
  function integral(a: number, b: number) {
    const m = (a + b) / 2,
      h = (b - a) / 2
    const speed = (k: number) => Math.hypot(...jet(c, m + k * h).d)
    return (
      h *
      (0.5688888888888889 * speed(0) +
        0.4786286704993665 * (speed(nodes[1]) + speed(-nodes[1])) +
        0.2369268850561891 * (speed(nodes[2]) + speed(-nodes[2])))
    )
  }
  function visit(a: number, b: number, coarse: number, depth: number) {
    check(++visits <= 32768, 'curve.integration')
    const mid = (a + b) / 2,
      l = integral(a, mid),
      r = integral(mid, b),
      length = l + r
    if (Math.abs(length - coarse) > 1e-9 * (length + b - a)) {
      check(depth < 20, 'curve.integration')
      visit(a, mid, l, depth + 1)
      visit(mid, b, r, depth + 1)
    } else {
      spans.push({ a, b, offset: total, length })
      total += length
    }
  }
  const keys = breaks(c)
  for (let i = 1; i < keys.length; i++) visit(keys[i - 1], keys[i], integral(keys[i - 1], keys[i]), 0)
  check(Number.isFinite(total), 'curve.length')
  return { spans, total, integral }
}
export const arcLength = (c: Curve3) => measure(c).total
export function resample(c: Curve3, count: number) {
  segments(count)
  const { spans, total, integral } = measure(c)
  positive(total)
  let i = 0
  return Array.from({ length: count + 1 }, (_, j) => {
    if (j === 0 || j === count) return point(c, j / count)
    const distance = (total * j) / count
    while (i + 1 < spans.length && spans[i].offset + spans[i].length < distance) i++
    const { a, b, offset } = spans[i]
    let lo = a,
      hi = b
    for (let k = 0; k < 36; k++) {
      const mid = (lo + hi) * 0.5
      if (integral(a, mid) + offset < distance) lo = mid
      else hi = mid
    }
    return point(c, (lo + hi) / 2)
  })
}
