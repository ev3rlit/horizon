import {
  add,
  cross,
  dot,
  geometry,
  mul,
  reject,
  sub,
  unit,
  vector,
  type Vector as V,
  type Vectors,
  type Geometry,
} from '../geometry/index.js'
import {
  axis,
  basis,
  bernstein,
  check,
  difference,
  gap,
  jet,
  mix,
  parameter,
  point,
  positive,
  segments,
  type Curve3,
  type SplineAxis,
} from './curve-kernel.js'

type Patch = {
  surface: 'spline'
  net: readonly Vectors[]
  weights: Vectors
  u: SplineAxis
  v: SplineAxis
}
type Frame = { t: V; x: V }
type Revolution = { surface: 'revolve'; profile: Curve3; origin: V; axis: V; angle: number }
export type Edge = 'u0' | 'u1' | 'v0' | 'v1'
export type Surface3 =
  | Patch
  | Revolution
  | { surface: 'loft'; sections: readonly Curve3[] }
  | { surface: 'sweep'; profile: Curve3; path: Curve3; frames: readonly Frame[] }
  | { surface: 'coons'; bottom: Curve3; top: Curve3; left: Curve3; right: Curve3 }
  | { surface: 'trim'; source: Surface3; u0: number; u1: number; v0: number; v1: number }
  | { surface: 'offset'; source: Surface3; distance: number }
  | { surface: 'extend'; source: Surface3; edge: Edge; amount: number }
  | { surface: 'blend'; a: Surface3; b: Surface3; tension: number }
  | { surface: 'stitch'; a: Surface3; b: Surface3; tolerance: number }

function tensor(net: readonly Vectors[], weights: Vectors, u: SplineAxis, v: SplineAxis): Surface3 {
  const n = net[0].length
  check(n * net.length <= 65536 && net.every((row) => row.length === n), 'surface.net')
  check(
    weights.length === net.length &&
      weights.every((row) => row.length === n && row.every((w) => w > 0 && Number.isFinite(w))),
    'surface.weights',
  )
  return {
    surface: 'spline',
    net: net.map((row) => row.map((p) => vector(p))),
    weights: weights.map((row) => [...row]),
    u,
    v,
  }
}
export function bezier(net: readonly Vectors[]) {
  return tensor(
    net,
    net.map((row) => row.map(() => 1)),
    bernstein(net[0]?.length ?? 0),
    bernstein(net.length),
  )
}
export function nurbs(
  net: readonly Vectors[],
  weights: Vectors,
  uDegree: number,
  vDegree: number,
  uKnots: V,
  vKnots: V,
) {
  return tensor(
    net,
    weights,
    axis(net[0]?.length ?? 0, uDegree, uKnots),
    axis(net.length, vDegree, vKnots),
  )
}

type Frame2 = { p: V; du: V; dv: V; uu: V; uv: V; vv: V }
// Tensor product rational surface. Differentiate in homogeneous coordinates
// before dividing by the weight. Rows advance v and columns advance u.
function tensorFrame(s: Patch, u: number, v: number): Frame2 {
  const U = basis(s.u, u),
    V = basis(s.v, v)
  const rows = Array.from({ length: 6 }, () => [0, 0, 0, 0])
  for (const a of U)
    for (const b of V) {
      const q = s.net[b.i][a.i],
        weight = s.weights[b.i][a.i]
      const coeff = [a.p * b.p, a.d * b.p, a.p * b.d, a.dd * b.p, a.d * b.d, a.p * b.dd]
      for (let k = 0; k < 6; k++) {
        const w = weight * coeff[k],
          r = rows[k]
        r[0] += w * q[0]
        r[1] += w * q[1]
        r[2] += w * q[2]
        r[3] += w
      }
    }
  const [o, ou, ov, ouu, ouv, ovv] = rows
  const inv = 1 / positive(o[3])
  const p = mul(o.slice(0, 3), inv)
  const first = (q: V) => sub(q.slice(0, 3), mul(p, q[3]))
  const du = mul(first(ou), inv),
    dv = mul(first(ov), inv)
  const uu = mul(sub(first(ouu), mul(du, 2 * ou[3])), inv)
  const uv = mul(sub(sub(first(ouv), mul(du, ov[3])), mul(dv, ou[3])), inv)
  const vv = mul(sub(first(ovv), mul(dv, 2 * ov[3])), inv)
  return { p, du, dv, uu, uv, vv }
}
export function revolve(profile: Curve3, origin: V, axis: V, angle: number): Surface3 {
  check(Number.isFinite(angle) && angle !== 0, 'surface.angle')
  return { surface: 'revolve', profile, origin: vector(origin), axis: unit(vector(axis)), angle }
}
function spun(s: Revolution, u: number, v: number): Frame2 {
  const { axis: n, angle } = s
  const a = angle * v,
    c = Math.cos(a),
    sin = Math.sin(a)
  const rotate = (p: V) => add(add(mul(p, c), mul(cross(n, p), sin)), mul(n, (1 - c) * dot(n, p)))
  const velocity = (p: V) => mul(cross(n, p), angle)
  const q = jet(s.profile, u),
    r = rotate(sub(q.p, s.origin)),
    du = rotate(q.d),
    dv = velocity(r)
  return { p: add(s.origin, r), du, dv, uu: rotate(q.dd), uv: velocity(du), vv: velocity(dv) }
}
export function loft(sections: readonly Curve3[]): Surface3 {
  check(sections.length >= 2 && sections.length <= 1024, 'surface.sections')
  return { surface: 'loft', sections: [...sections] }
}
// Interpolate each station exactly. The two outer derivatives use one-sided secants.
function through(sections: readonly Curve3[], u: number, v: number) {
  const n = sections.length - 1
  const j = Math.min(Math.floor(v * n), n - 1),
    t = v * n - j
  const p = point(sections[j], u),
    q = point(sections[j + 1], u)
  if (n === 1) return mix(p, q, t)
  const a = j === 0 ? sub(q, p) : mul(sub(q, point(sections[j - 1], u)), 0.5)
  const b = j + 1 === n ? sub(q, p) : mul(sub(point(sections[j + 2], u), p), 0.5)
  return add(mix(p, q, t * t * (3 - 2 * t)), add(mul(a, t * (t - 1) ** 2), mul(b, t * t * (t - 1))))
}
export function coonsPatch(bottom: Curve3, top: Curve3, left: Curve3, right: Curve3): Surface3 {
  for (const [i, c] of [left, right].entries()) {
    check(
      gap(point(c, 0), point(bottom, i)) < 1e-9 && gap(point(c, 1), point(top, i)) < 1e-9,
      'surface.corners',
    )
  }
  return { surface: 'coons', bottom, top, left, right }
}

// Transport the cross-section axis by the shortest rotation between tangents.
// Exact 180 degree reversals are ambiguous and must be split by the author.
function transport({ t, x }: Frame, to: V) {
  const denominator = 1 + dot(t, to)
  check(denominator > 1e-10, 'surface.reversal')
  return unit(sub(x, mul(add(t, to), dot(x, to) / denominator)))
}
export function sweep(profile: Curve3, path: Curve3, up: V): Surface3 {
  const tangent = unit(jet(path, 0).d)
  const frames = [{ t: tangent, x: unit(cross(vector(up), tangent)) }]
  for (let i = 1; i <= 64; i++) {
    const t = unit(jet(path, i / 64).d)
    frames.push({ t, x: transport(frames[i - 1], t) })
  }
  return { surface: 'sweep', profile, path, frames }
}

export function trim(source: Surface3, u0: number, u1: number, v0: number, v1: number): Surface3 {
  check(parameter(u0) < parameter(u1) && parameter(v0) < parameter(v1), 'surface.domain')
  return { surface: 'trim', source, u0, u1, v0, v1 }
}
export function extend(source: Surface3, edge: Edge, amount: number): Surface3 {
  check(['u0', 'u1', 'v0', 'v1'].includes(edge), 'surface.edge')
  return { surface: 'extend', source, edge, amount: positive(amount) }
}
export function offset(source: Surface3, distance: number): Surface3 {
  check(Number.isFinite(distance), 'surface.distance')
  return { surface: 'offset', source, distance }
}
export function blend(a: Surface3, b: Surface3, tension: number): Surface3 {
  return { surface: 'blend', a, b, tension: positive(tension) }
}
export function stitch(a: Surface3, b: Surface3, tolerance: number): Surface3 {
  check(tolerance >= 0 && Number.isFinite(tolerance), 'surface.tolerance')
  for (let i = 0; i <= 64; i++)
    check(gap(position(a, i / 64, 1), position(b, i / 64, 0)) <= tolerance, 'surface.seam')
  return { surface: 'stitch', a, b, tolerance }
}

// Differentiating a derived patch samples its source repeatedly. Bound
// nested evaluations per request, including saved plans and surface inputs.
function charge(s: Surface3, budget: { left: number }) {
  const cost = s.surface === 'spline' ? Math.ceil(((s.u.degree + 1) * (s.v.degree + 1)) / 16) : 1
  budget.left -= cost
  check(budget.left >= 0, 'surface.limit')
}
export function position(s: Surface3, u: number, v: number, budget = { left: 16384 }): V {
  charge(s, budget)
  parameter(u)
  parameter(v)
  switch (s.surface) {
    case 'spline':
      return vector(tensorFrame(s, u, v).p)
    case 'loft':
      return through(s.sections, u, v)
    case 'revolve':
      return spun(s, u, v).p
    case 'sweep': {
      const j = jet(s.path, v),
        t = unit(j.d)
      const x = transport(s.frames[Math.floor(v * 64)], t),
        y = cross(t, x)
      const [a, b, c] = point(s.profile, u)
      return add(add(j.p, mul(x, a)), add(mul(y, b), mul(t, c)))
    }
    case 'coons': {
      const l = point(s.left, v),
        r = point(s.right, v)
      const p = mix(point(s.bottom, u), point(s.top, u), v)
      const q = mix(
        mix(point(s.left, 0), point(s.left, 1), v),
        mix(point(s.right, 0), point(s.right, 1), v),
        u,
      )
      return add(p, sub(mix(l, r, u), q))
    }
    case 'trim':
      return position(s.source, (1 - u) * s.u0 + u * s.u1, (1 - v) * s.v0 + v * s.v1, budget)
    case 'extend': {
      const alongU = s.edge[0] === 'u',
        end = s.edge[1] === '0' ? 0 : 1
      const t = (alongU ? u : v) * (1 + s.amount) - (end ? 0 : s.amount)
      if (t >= 0 && t <= 1) return position(s.source, alongU ? t : u, alongU ? v : t, budget)
      const j = frame(s.source, alongU ? end : u, alongU ? v : end, budget)
      return add(j.p, mul(alongU ? j.du : j.dv, t - end))
    }
    case 'offset': {
      const j = frame(s.source, u, v, budget)
      return add(j.p, mul(normalOf(j), s.distance))
    }
    case 'blend': {
      const left = frame(s.a, u, 1, budget),
        right = frame(s.b, u, 0, budget)
      const p = mix(left.p, right.p, v * v * (3 - 2 * v))
      return add(
        p,
        add(mul(left.dv, s.tension * v * (v - 1) ** 2), mul(right.dv, s.tension * v * v * (v - 1))),
      )
    }
    case 'stitch': {
      if (v === 0.5) {
        const p = position(s.a, u, 1, budget)
        check(gap(p, position(s.b, u, 0, budget)) <= s.tolerance, 'surface.seam')
        return p
      }
      return v < 0.5 ? position(s.a, u, 2 * v, budget) : position(s.b, u, 2 * v - 1, budget)
    }
    default:
      return reject('surface.kind')
  }
}
export function frame(s: Surface3, u: number, v: number, budget = { left: 16384 }): Frame2 {
  charge(s, budget)
  parameter(u)
  parameter(v)
  if (s.surface === 'spline') return tensorFrame(s, u, v)
  if (s.surface === 'revolve') return spun(s, u, v)
  if (s.surface === 'trim') {
    const x = s.u1 - s.u0,
      y = s.v1 - s.v0
    const j = frame(s.source, (1 - u) * s.u0 + u * s.u1, (1 - v) * s.v0 + v * s.v1, budget)
    return {
      p: j.p,
      du: mul(j.du, x),
      dv: mul(j.dv, y),
      uu: mul(j.uu, x * x),
      uv: mul(j.uv, x * y),
      vv: mul(j.vv, y * y),
    }
  }
  if (s.surface === 'stitch') {
    if (v === 0.5) position(s, u, v, budget)
    const j = v <= 0.5 ? frame(s.a, u, v * 2, budget) : frame(s.b, u, v * 2 - 1, budget)
    return { ...j, dv: mul(j.dv, 2), uv: mul(j.uv, 2), vv: mul(j.vv, 4) }
  }
  const horizontal = (t: number) => difference((x) => position(s, x, t, budget), u)
  const a = horizontal(v)
  const b = difference((y) => position(s, u, y, budget), v)
  return { p: a.p, du: a.d, dv: b.d, uu: a.dd, vv: b.dd, uv: difference((y) => horizontal(y).d, v).d }
}
export function normalOf(j: Frame2) {
  return unit(cross(unit(j.du), unit(j.dv)))
}
export function curvature(s: Surface3, u: number, v: number) {
  const j = frame(s, u, v),
    n = normalOf(j)
  const E = dot(j.du, j.du),
    F = dot(j.du, j.dv),
    G = dot(j.dv, j.dv)
  const a = dot(j.uu, n),
    b = dot(j.uv, n),
    c = dot(j.vv, n)
  const d = positive(E * G - F * F)
  const mean = (a * G - 2 * b * F + c * E) / (2 * d),
    gaussian = (a * c - b * b) / d
  const delta = Math.sqrt(Math.max(0, mean * mean - gaussian))
  check([mean, gaussian, mean - delta, mean + delta].every(Number.isFinite), 'surface.curvature')
  return { mean, gaussian, minimum: mean - delta, maximum: mean + delta }
}

// UVs stay per corner at the shared 0/1 seam of a complete revolution.
// A profile endpoint on the axis contracts to one pole and triangular fans.
export function tessellate(s: Surface3, columns: number, rows: number, key: string): Geometry {
  check(
    segments(columns) * segments(rows) <= 65536 && typeof key === 'string' && key.length > 0,
    'surface.limit',
  )
  const closed = s.surface === 'revolve' && Math.abs(Math.abs(s.angle) - 2 * Math.PI) < 1e-12
  if (closed) check(rows >= 3, 'surface.resolution')
  if (s.surface === 'stitch') check(rows % 2 === 0, 'surface.resolution')
  const positions: V[] = [],
    corners: number[] = [],
    uv: V[] = [],
    normals: V[] = []
  const budget = { left: 4_000_000 }
  function vertex(u: number, v: number) {
    const j = frame(s, u, v, budget)
    const pole = s.surface === 'revolve' && (u === 0 || u === 1) && Math.hypot(...j.dv) <= 1e-12
    return { id: positions.push(j.p) - 1, uv: [u, v], normal: pole ? null : normalOf(j) }
  }
  type Vertex = ReturnType<typeof vertex>
  function emit(a: Vertex, b: Vertex, c: Vertex) {
    if (a.id === b.id || b.id === c.id || a.id === c.id) return
    const p = positions[a.id],
      q = positions[b.id],
      r = positions[c.id]
    const face = unit(cross(sub(q, p), sub(r, p)))
    for (const corner of [a, b, c]) {
      corners.push(corner.id)
      uv.push(corner.uv)
      normals.push(corner.normal ?? face)
    }
  }
  const first = Array.from({ length: columns + 1 }, (_, i) => vertex(i / columns, 0))
  let previous = first
  for (let j = 1; j <= rows; j++) {
    const next = first.map((sample, i) => {
      if ((closed && j === rows) || !sample.normal) return { ...sample, uv: [i / columns, j / rows] }
      return vertex(i / columns, j / rows)
    })
    for (let i = 0; i < columns; i++) {
      emit(previous[i], previous[i + 1], next[i + 1])
      emit(previous[i], next[i + 1], next[i])
    }
    previous = next
  }
  check(corners.length > 0, 'surface.degenerate')
  return geometry.create({ key, positions, corners, uv, normals })
}
