import { fail } from '../../ir/fault'
import { field } from './field'
import { fieldNode, within, type Field, type Point } from './node'
import { point } from './point'

type XY = readonly [number, number]
type Matrix = readonly [number, number, number, number]
type Guarantee = 'exact' | 'bound' | 'signOnly'
type Metric = Readonly<{ scale: number; guarantee: Guarantee }>
type Chart = Point & Readonly<{ metric: Metric }>
type WidthMode = 'exact' | 'conservative'

/** Negative inside. A bound is a 1-Lipschitz lower bound on the magnitude of the true distance.
 * Arbitrary warps and discontinuous charts support membership only. */
export type PatternDistance = Readonly<{ field: Field; guarantee: Guarantee }>

function invalid(key: string, message: string): never {
  return fail('material.pattern', [key], message, {}, 'validation')
}

function metric(at: Point): Metric {
  if ('metric' in at) return (at as Chart).metric
  if (at.op === 'world' || at.op === 'object' || at.op === 'instance')
    return { scale: 1, guarantee: 'exact' }
  return { scale: 1, guarantee: 'signOnly' }
}

function checked(p: XY) {
  if (p.length !== 2 || !p.every((n) => Number.isFinite(Math.fround(n))))
    invalid('point', 'Expected two finite coordinates.')
  return p
}

function chart(at: Point, x: Field, y: Field, m: Metric): Chart {
  return Object.freeze({ ...point.warp(at, [x, y, 0]), metric: Object.freeze(m) })
}

// The existing piece operation replaces the previous polynomial from x = 0 inclusive.
// Its derivative is zero on either open side. No string parsing or new shader primitive.
function nonnegative(x: Field) {
  return fieldNode('field_piece($0, $1, 0.0, vec4f(1.0, 0.0, 0.0, 0.0))', [field.constant(0), x], {
    op: 'piece',
    uses: ['field.values'],
    literals: [0, 1, 0, 0, 0],
  })
}

function affine(at: Point, matrix: Matrix, translation: XY = [0, 0]): Chart {
  const [a, b, c, d] = matrix,
    [tx, ty] = checked(translation)
  const det = a * d - b * c
  if (
    matrix.length !== 4 ||
    !matrix.every((n) => Number.isFinite(Math.fround(n))) ||
    !Number.isFinite(det) ||
    Math.fround(a) * Math.fround(d) === Math.fround(b) * Math.fround(c)
  )
    invalid('matrix', 'Expected a nonsingular row-major 2×2 matrix.')
  const first = a * a + c * c,
    second = b * b + d * d,
    dot = a * b + c * d
  // Operator norm of the sampling map. A similarity preserves distance after one scalar correction.
  const norm = Math.sqrt((first + second + Math.hypot(first - second, 2 * dot)) / 2)
  const old = metric(at),
    scale = old.scale / norm
  if (!Number.isFinite(Math.fround(scale)) || !Math.fround(scale))
    invalid('matrix', 'Unrepresentable coordinate scale.')
  const guarantee =
    old.guarantee === 'exact' && (first !== second || dot !== 0) ? 'bound' : old.guarantee
  const x = field.coordinate('x', at),
    y = field.coordinate('y', at)
  const row = (u: number, v: number, t: number) =>
    field.add(field.multiply(x, u), field.multiply(y, v), t)
  return chart(at, row(a - 1, b, tx), row(c, d - 1, ty), { scale, guarantee })
}

/** XY sampling transforms, with z unchanged. Rotation is in radians. Use a local chart near its
 * origin: material coordinates are f32 on the device. Repeat seams have no derivative. */
export const patternPoint = {
  /** Row-major sampling matrix, followed by translation in chart units. */
  affine,
  translate: (at: Point, by: XY) => affine(at, [1, 0, 0, 1], by),
  rotate(at: Point, radians: number, pivot: XY = [0, 0]) {
    const [x, y] = checked(pivot),
      s = Math.sin(radians),
      c = Math.cos(radians)
    return affine(at, [c, -s, s, c], [x - c * x + s * y, y - s * x - c * y])
  },
  /** Reflect one coordinate about the line x=offset or y=offset. */
  reflect(at: Point, axis: 'x' | 'y', offset = 0) {
    return axis === 'x'
      ? affine(at, [-1, 0, 0, 1], [2 * offset, 0])
      : affine(at, [1, 0, 0, -1], [0, 2 * offset])
  },
  /** Centre each axis in [-period/2,period/2). Align the carrier to the unit world lattice,
   * then shift its phase rather than snapping a requested period to whole lines per origin cell. */
  repeat(at: Point, period: XY) {
    const [sx, sy] = checked(period)
    const world = point.world()
    function wrap(axis: 'x' | 'y', size: number) {
      within(size, 'period', 1e-5, 1e5)
      const x = field.coordinate(axis, at)
      const shift = field.subtract(field.multiply(x, 1 / size), field.coordinate(axis, world))
      const { distance } = field.stripes({
        at: world,
        direction: axis === 'x' ? [1, 0, 0] : [0, 1, 0],
        spacing: 1,
        shift,
      })
      // JS and shader round may choose opposite integers at a tie.
      const centred = field.subtract(distance, nonnegative(field.subtract(distance, 0.5)))
      return field.subtract(field.multiply(centred, size), x)
    }
    return chart(at, wrap('x', sx), wrap('y', sy), { scale: 1, guarantee: 'signOnly' })
  },
} as const

function result(value: Field, guarantee: Guarantee): PatternDistance {
  return Object.freeze({ field: value, guarantee })
}
function measured(at: Point, value: Field) {
  const { scale, guarantee } = metric(at)
  return result(scale === 1 ? value : field.multiply(value, scale), guarantee)
}

type Pair = readonly [Field, Field]
function relative([x, y]: Pair, origin: XY): Pair {
  const [u, v] = checked(origin)
  return [field.subtract(x, u), field.subtract(y, v)]
}
function axes(at: Point): Pair {
  return [field.coordinate('x', at), field.coordinate('y', at)]
}
function length(x: Field, y: Field) {
  const q = field.add(field.multiply(x, x), field.multiply(y, y))
  // q/sqrt(q) has value zero at q=0 when evaluated by the material algebra. Scale from metres
  // to micrometres before power's 1e-6 floor so submillimetre corners stay round.
  return field.divide(field.multiply(q, 1e6), field.power(field.multiply(q, 1e12), 0.5))
}

function segment(p: Pair, a: XY, b: XY) {
  const [x, y] = relative(p, a),
    dx = b[0] - a[0],
    dy = b[1] - a[1]
  const size = Math.hypot(dx, dy)
  if (size === 0) return length(x, y)
  const u = dx / size,
    v = dy / size
  const t = field.clamp(field.add(field.multiply(x, u), field.multiply(y, v)), 0, size)
  return length(field.subtract(x, field.multiply(t, u)), field.subtract(y, field.multiply(t, v)))
}

function checkPolygon(vertices: readonly XY[]) {
  if (vertices.length < 3) invalid('polygon', 'A polygon needs three or more vertices.')
  const edges = vertices.map(
    (v, i) => [checked(v), checked(vertices[(i + 1) % vertices.length])] as const,
  )
  const side = ([x, y]: XY, b: XY, c: XY) => (b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)
  const overlaps = (a: number, b: number, c: number, d: number) =>
    Math.max(Math.min(a, b), Math.min(c, d)) <= Math.min(Math.max(a, b), Math.max(c, d))
  for (const [i, [a, b]] of edges.entries()) {
    const c = edges[(i + 1) % edges.length][1]
    if (a[0] === b[0] && a[1] === b[1]) invalid('polygon', 'A polygon edge cannot have zero length.')
    if (side(a, b, c) === 0 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0)
      invalid('polygon', 'Adjacent edges must not overlap.')
    for (let j = i + 2; j < edges.length; j++) {
      if (i === 0 && j === edges.length - 1) continue
      const [c, d] = edges[j]
      if (
        overlaps(a[0], b[0], c[0], d[0]) &&
        overlaps(a[1], b[1], c[1], d[1]) &&
        side(a, b, c) * side(a, b, d) <= 0 &&
        side(c, d, a) * side(c, d, b) <= 0
      )
        invalid('polygon', 'Use a simple polygon without crossing or touching edges.')
    }
  }
  return edges
}

function polygon(vertices: readonly XY[], at: Point = point.world()) {
  const edges = checkPolygon(vertices)
  const p = axes(at)
  const distances: Field[] = [],
    signs: Field[] = []
  for (const [a, b] of edges) {
    distances.push(segment(p, a, b))
    if (a[1] === b[1]) continue
    // Positive-x ray, with each upward crossing including its lower endpoint only.
    const [lo, hi] = a[1] < b[1] ? [a, b] : [b, a]
    const [x, y] = relative(p, lo)
    const active = field.subtract(nonnegative(y), nonnegative(field.subtract(p[1], hi[1])))
    const before = nonnegative(
      field.subtract(field.multiply(y, hi[0] - lo[0]), field.multiply(x, hi[1] - lo[1])),
    )
    signs.push(field.subtract(1, field.multiply(2, active, before)))
  }
  return measured(at, field.multiply(field.minimum(distances[0], ...distances.slice(1)), ...signs))
}

function bounded(a: PatternDistance, b: PatternDistance): Guarantee {
  return a.guarantee === 'signOnly' || b.guarantee === 'signOnly' ? 'signOnly' : 'bound'
}
function requireMetric(shape: PatternDistance, mode: WidthMode) {
  if (shape.guarantee !== 'exact' && !(mode === 'conservative' && shape.guarantee === 'bound'))
    invalid('guarantee', 'Recompute metric distance before specifying a physical width.')
}

/** Signed XY distances in metres on world and object charts. Boolean combinations preserve
 * lower bounds. A conservative band may extend further than its nominal width near joins. */
export const patternDistance = {
  circle(radius: number, center: XY = [0, 0], at: Point = point.world()) {
    const [x, y] = relative(axes(at), center)
    return measured(at, field.subtract(length(x, y), within(radius, 'radius', 1e-9, 1e9)))
  },
  /** Half extents, so a 0.2 m square has halfSize [0.1,0.1]. */
  box(halfSize: XY, center: XY = [0, 0], at: Point = point.world()) {
    const [x, y] = relative(axes(at), center),
      [a, b] = checked(halfSize)
    if (!(a > 0 && b > 0)) invalid('halfSize', 'Both extents must be positive.')
    const u = field.subtract(field.absolute(x), a),
      v = field.subtract(field.absolute(y), b)
    return measured(
      at,
      field.add(length(field.maximum(u, 0), field.maximum(v, 0)), field.minimum(field.maximum(u, v), 0)),
    )
  },
  capsule(a: XY, b: XY, radius: number, at: Point = point.world()) {
    return measured(
      at,
      field.subtract(segment(axes(at), checked(a), checked(b)), within(radius, 'radius', 1e-9, 1e9)),
    )
  },
  /** Simple, possibly concave polygon, in either winding. Do not repeat the first vertex. */
  polygon,
  signOnly: (signed: Field) => result(signed, 'signOnly'),
  union: (a: PatternDistance, b: PatternDistance) =>
    result(field.minimum(a.field, b.field), bounded(a, b)),
  intersection: (a: PatternDistance, b: PatternDistance) =>
    result(field.maximum(a.field, b.field), bounded(a, b)),
  difference: (a: PatternDistance, b: PatternDistance) =>
    result(field.maximum(a.field, field.multiply(b.field, -1)), bounded(a, b)),
  smoothUnion(a: PatternDistance, b: PatternDistance, widthM: number, mode: WidthMode = 'exact') {
    requireMetric(a, mode)
    requireMetric(b, mode)
    return result(field.smoothMinimum(a.field, b.field, widthM), 'bound')
  },
  /** Half-open membership. The zero contour is outside, with no implied feather width. */
  inside: (shape: PatternDistance) => field.invert(nonnegative(shape.field)),
  /** Positive offsets grow the region. The new level set is a bound after topology changes. */
  offset(shape: PatternDistance, byM: number, mode: WidthMode = 'exact') {
    requireMetric(shape, mode)
    return byM === 0 ? shape : result(field.subtract(shape.field, byM), 'bound')
  },
  /** Centred stroke, in metres. Conservative mode takes the sublevel band of the lower bound. */
  outline(shape: PatternDistance, widthM: number, mode: WidthMode = 'exact') {
    requireMetric(shape, mode)
    const half = within(widthM, 'width', 1e-9, 1e9) / 2
    if (shape.guarantee === 'exact') return field.line(shape.field, widthM)
    const edge = field.subtract(field.absolute(shape.field), half)
    return field.smooth(edge, 1e-9, -1e-9)
  },
} as const

/** Reproject local XY, Y along a cylinder, or a unit sphere. The angular coordinate is in turns,
 * scaled to the chosen circumference. The seam is on the negative X axis. */
export function patternProjection(
  at: Point,
  mode: 'polar' | 'cylindrical' | 'spherical',
  circumference: number,
) {
  within(circumference, 'circumference', 1e-5, 1e5)
  const x = field.coordinate('x', at),
    y = field.coordinate('y', at),
    z = field.coordinate('z', at)
  const azimuth = (u: Field, v: Field) => {
    // Approximate atan on [0,1], then reflect across the diagonal and axes. All operations
    // preserve field derivatives outside the origin and branch cut.
    const a = field.absolute(u),
      b = field.absolute(v)
    const t = field.divide(field.minimum(a, b), field.maximum(a, b, 1e-6))
    const angle = field.multiply(
      t,
      field.add(
        Math.PI / 4,
        field.multiply(field.invert(t), field.add(0.2447, field.multiply(0.0663, t))),
      ),
      1 / (2 * Math.PI),
    )
    const acute = field.mix(angle, field.subtract(0.25, angle), nonnegative(field.subtract(b, a)))
    const half = field.mix(field.subtract(0.5, acute), acute, nonnegative(u))
    return field.multiply(half, field.subtract(field.multiply(2, nonnegative(v)), 1), circumference)
  }
  const vertical = mode === 'polar' ? y : z
  const radius = length(x, vertical)
  const u = azimuth(x, vertical)
  const v = mode === 'polar' ? radius : mode === 'spherical' ? azimuth(radius, y) : y
  const depth = mode === 'polar' ? z : mode === 'spherical' ? length(radius, y) : radius
  return point.warp(at, [field.subtract(u, x), field.subtract(v, y), field.subtract(depth, z)])
}

/** Rotate each sample about the origin by its distance times the given rate. */
export function patternTwist(at: Point, turnsPerM: number) {
  const [x, y] = axes(at)
  const t = field.multiply(length(x, y), turnsPerM)
  const s = field.sine(t),
    c = field.subtract(field.sine(field.add(t, 0.25)), 1)
  return point.warp(at, [
    field.subtract(field.multiply(x, c), field.multiply(y, s)),
    field.add(field.multiply(y, c), field.multiply(x, s)),
    0,
  ])
}
