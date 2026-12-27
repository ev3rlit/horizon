/** Unit-labelled scalar curves on an arbitrary ordered axis. @module */
import { EngineFault, issue } from '../result.js'
import { freeze } from '../declarations.js'
export type CurveKey = Readonly<{
  x: number
  y: number
  inSlope?: number
  outSlope?: number
  locked?: boolean
}>
export type Curve = Readonly<{
  axis: string
  unit: string
  keys: readonly CurveKey[]
  mode: 'linear' | 'step' | 'hermite'
}>
function assert(condition: unknown): asserts condition {
  if (!condition)
    throw new EngineFault(issue('curve.invalid', { phase: 'validation', kind: 'rejection' }))
}
/** Create a labelled curve with finite keys in strictly increasing axis order. */
function keyframes(
  keys: readonly CurveKey[],
  axis = 's',
  unit = 'ratio',
  mode: Curve['mode'] = 'linear',
): Curve {
  assert(
    ['linear', 'step', 'hermite'].includes(mode) &&
      axis &&
      unit &&
      keys.length &&
      keys.every(
        ({ x, y, inSlope = 0, outSlope = 0 }, i) =>
          [x, y, inSlope, outSlope].every(Number.isFinite) && (!i || x > keys[i - 1].x),
      ),
  )
  return freeze({ keys: keys.map((k) => ({ ...k })), axis, unit, mode })
}
function segment(c: Curve, x: number, side: 'left' | 'right' = 'right') {
  assert(Number.isFinite(x))
  const k = c.keys
  let lo = 0,
    hi = k.length
  while (lo < hi) {
    const i = (lo + hi) >>> 1
    if (x < k[i].x || (side === 'left' && x === k[i].x)) hi = i
    else lo = i + 1
  }
  const a = k[Math.max(0, lo - 1)],
    b = k[Math.min(lo, k.length - 1)]
  const d = b.x - a.x || 1,
    t = a === b ? 0 : (x - a.x) / d
  return { a, b, d, t }
}
function evaluate(c: Curve, x: number, diff = false, side: 'left' | 'right' = 'right') {
  const { a, b, d, t } = segment(c, x, side)
  if (c.mode === 'step' || a === b) return diff ? 0 : a.y
  const v = b.y - a.y
  if (c.mode === 'linear') return diff ? v / d : a.y + t * v
  const m = (a.outSlope ?? 0) * d,
    n = (b.inSlope ?? 0) * d
  const p = 3 * v - 2 * m - n,
    q = m + n - 2 * v
  return diff ? (m + t * (2 * p + 3 * q * t)) / d : a.y + t * (m + t * (p + q * t))
}
export type RationalBezier = Readonly<{
  axis: string
  unit: string
  mode: 'bezier'
  points: readonly CurveKey[]
  weights: readonly number[]
}>
/** Create a cubic polynomial or a positive-weight Bézier with monotone time controls. */
function bezier(a: number, b: number, c: number, d: number): Curve
function bezier(
  points: readonly CurveKey[],
  weights: readonly number[],
  axis?: string,
  unit?: string,
): RationalBezier
function bezier(
  a: number | readonly CurveKey[],
  b: number | readonly number[],
  c: string | number = 's',
  d: string | number = 'ratio',
): Curve | RationalBezier {
  if (typeof a === 'number' && typeof b === 'number' && typeof c === 'number' && typeof d === 'number')
    return hermite([
      { x: 0, y: a, outSlope: 3 * (b - a) },
      { x: 1, y: d, inSlope: 3 * (d - c) },
    ])
  assert(
    typeof a !== 'number' &&
      typeof b !== 'number' &&
      typeof c === 'string' &&
      c &&
      typeof d === 'string' &&
      d,
  )
  assert(a.length >= 2 && a.length <= 32 && a.length === b.length && a[0].x < a.at(-1)!.x)
  assert(
    a.every(
      (p, i) =>
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        (!i || p.x >= a[i - 1].x) &&
        b[i] > 0 &&
        Number.isFinite(b[i]),
    ),
  )
  return freeze({
    axis: c,
    unit: d,
    mode: 'bezier' as const,
    points: a.map(({ x, y }) => ({ x, y })),
    weights: [...b],
  })
}
function rational(c: RationalBezier, x: number, diff = false, side: 'left' | 'right' = 'right') {
  assert(Number.isFinite(x))
  const a = c.points[0],
    b = c.points.at(-1)!
  if (x < a.x || (x === a.x && side === 'left')) return diff ? 0 : a.y
  if (x > b.x || (x === b.x && side === 'right')) return diff ? 0 : b.y
  if (!diff && x === a.x) return a.y
  const max = Math.max(...c.weights)
  // Keep the two penultimate homogeneous controls for the derivative of y(x).
  function at(t: number) {
    const points = c.points.map((p, i) => {
      const w = c.weights[i] / max
      return [p.x * w, p.y * w, w]
    })
    for (let n = points.length - 1; n > 1; n--)
      for (let i = 0; i < n; i++)
        for (let j = 0; j < 3; j++) points[i][j] = (1 - t) * points[i][j] + t * points[i + 1][j]
    const [l, r] = points,
      w = (1 - t) * l[2] + t * r[2]
    const v = (j: number) => ((1 - t) * l[j] + t * r[j]) / w
    return { x: v(0), y: v(1), dx: r[0] * l[2] - l[0] * r[2], dy: r[1] * l[2] - l[1] * r[2] }
  }
  let lo = 0,
    hi = 1,
    t = x === a.x ? 0 : x === b.x ? 1 : 0.5,
    v = at(t)
  for (let i = 0; i < 64 && v.x !== x && x > a.x && x < b.x; i++) {
    if (v.x < x) lo = t
    else hi = t
    t = (lo + hi) / 2
    v = at(t)
  }
  const result = diff ? v.dy / v.dx : v.y
  assert(Number.isFinite(result))
  return result
}
/** Sample with endpoint clamping and right-continuous step changes. */
function sample(c: Curve | RationalBezier, x: number) {
  return c.mode === 'bezier' ? rational(c, x) : evaluate(c, x)
}
/** Select the left or right derivative at a key. Held tails have zero derivative. */
function derivative(c: Curve | RationalBezier, x: number, side: 'left' | 'right' = 'right') {
  assert(side === 'left' || side === 'right')
  return c.mode === 'bezier' ? rational(c, x, true, side) : evaluate(c, x, true, side)
}
export type CurveSpan = Readonly<{ start: number; end: number; from: number; to: number }>
/** Split a continuous curve at keys and interior derivative roots, in traversal order. */
function spans(c: Curve, a: number, b: number): readonly CurveSpan[] {
  assert(c.mode !== 'step' && Number.isFinite(a) && Number.isFinite(b))
  if (a === b) return []
  const lo = Math.min(a, b),
    hi = Math.max(a, b),
    cuts = new Set([a, b])
  for (const [i, k] of c.keys.entries()) {
    if (lo < k.x && k.x < hi) cuts.add(k.x)
    if (!i || c.mode !== 'hermite' || k.x <= lo || c.keys[i - 1].x >= hi) continue
    const l = c.keys[i - 1],
      d = k.x - l.x,
      v = k.y - l.y,
      m = (l.outSlope ?? 0) * d,
      n = (k.inSlope ?? 0) * d
    const A = 3 * (m + n - 2 * v),
      B = 2 * (3 * v - 2 * m - n),
      D = B * B - 4 * A * m
    assert([A, B, D].every(Number.isFinite))
    if (D < 0) continue
    const q = -0.5 * (B + (B < 0 ? -1 : 1) * Math.sqrt(D))
    const roots = A === 0 ? (B === 0 ? [] : [-m / B]) : q === 0 ? [0] : [q / A, m / q]
    for (const r of roots) {
      const x = l.x + r * d
      if (r > 0 && r < 1 && x > lo && x < hi) cuts.add(x)
    }
  }
  const xs = [...cuts].sort((x, y) => (a < b ? x - y : y - x))
  return freeze(
    xs.slice(1).map((end, i) => ({ start: xs[i], end, from: sample(c, xs[i]), to: sample(c, end) })),
  )
}
/** Invert a monotone branch. A target on a plateau requires an explicit first or last policy. */
function invert(
  c: Curve,
  target: number,
  start: number,
  end: number,
  stop: 'first' | 'last' | 'reject' = 'reject',
) {
  assert(Number.isFinite(target) && start < end && ['first', 'last', 'reject'].includes(stop))
  const parts = spans(c, start, end),
    dir = Math.sign(sample(c, end) - sample(c, start))
  assert(parts.every((s) => s.to === s.from || Math.sign(s.to - s.from) === dir))
  const flat = parts.filter((s) => s.from === target && s.to === target)
  if (flat.length) {
    assert(stop !== 'reject')
    return stop === 'first' ? flat[0].start : flat.at(-1)!.end
  }
  const segment = parts.find((s) => target >= Math.min(s.from, s.to) && target <= Math.max(s.from, s.to))
  assert(segment)
  if (target === segment.from) return segment.start
  if (target === segment.to) return segment.end
  let l = segment.start,
    r = segment.end
  for (let i = 0; i < 64; i++) {
    const mid = l + (r - l) / 2,
      y = sample(c, mid)
    if (y === target) return mid
    if ((y - target) * dir < 0) l = mid
    else r = mid
  }
  return l + (r - l) / 2
}
/** Integrate polynomial spans exactly up to floating point roundoff. Supplying a tolerance requests a unit and error report. */
function integral(c: Curve, a: number, b: number): number
function integral(
  c: Curve,
  a: number,
  b: number,
  tolerance: number,
): { value: number; unit: string; error: number; withinTolerance: boolean }
function integral(c: Curve, a: number, b: number, tolerance?: number) {
  assert(
    Number.isFinite(a) &&
      Number.isFinite(b) &&
      (tolerance === undefined || (Number.isFinite(tolerance) && tolerance >= 0)),
  )
  const lo = Math.min(a, b),
    hi = Math.max(a, b)
  const cuts = [lo, ...c.keys.map((k) => k.x).filter((x) => x > lo && x < hi), hi]
  let magnitude = 0
  const value =
    (a > b ? -1 : 1) *
    cuts.slice(1).reduce((sum, r, i) => {
      const l = cuts[i],
        m = l + (r - l) / 2,
        h = (r - l) / Math.sqrt(12)
      const p = sample(c, m - h),
        q = sample(c, m + h)
      magnitude += ((r - l) * (Math.abs(p) + Math.abs(q))) / 2
      return sum + ((r - l) * (p + q)) / 2
    }, 0)
  assert(Number.isFinite(value) && Number.isFinite(magnitude))
  if (tolerance === undefined) return value
  const error = Number.EPSILON * (cuts.length + 16) * magnitude
  return { value, unit: c.unit + '*' + c.axis, error, withinTolerance: error <= tolerance }
}
/** Sample at a new strictly increasing set of coordinates and connect with lines. */
function resample(c: Curve | RationalBezier, axis: readonly number[]) {
  return keyframes(
    axis.map((x) => ({ x, y: sample(c, x) })),
    c.axis,
    c.unit,
  )
}
/** Reduce linear keys to an absolute error tolerance while preserving locked keys. */
function simplify(c: Curve, tolerance: number): Curve
function simplify(
  c: Curve,
  tolerance: number,
  policy: { markers: readonly number[]; markerTolerance: number },
): Curve & { loss: { maximum: number; at: number; marker: number; removed: number } }
function simplify(
  c: Curve,
  tolerance: number,
  policy?: { markers: readonly number[]; markerTolerance: number },
) {
  assert(tolerance >= 0 && Number.isFinite(tolerance) && c.mode === 'linear')
  const kept = new Set([0, c.keys.length - 1])
  const pending = [[0, c.keys.length - 1]]
  while (pending.length) {
    const [l, r] = pending.pop()!,
      a = c.keys[l],
      b = c.keys[r]
    let best = tolerance,
      index = -1
    for (let i = l + 1; i < r; i++) {
      const k = c.keys[i],
        error = Math.abs(k.y - a.y - ((b.y - a.y) * (k.x - a.x)) / (b.x - a.x))
      if (k.locked || error > best) {
        index = i
        best = error
        if (k.locked) break
      }
    }
    if (index > 0) {
      kept.add(index)
      pending.push([l, index], [index, r])
    }
  }
  const result = keyframes(
    c.keys.filter((_, i) => kept.has(i)),
    c.axis,
    c.unit,
  )
  if (!policy) return result
  assert(Number.isFinite(policy.markerTolerance) && policy.markerTolerance >= 0)
  let maximum = 0,
    at = c.keys[0].x,
    marker = 0
  for (const k of c.keys) {
    const err = Math.abs(k.y - sample(result, k.x))
    if (err > maximum) {
      maximum = err
      at = k.x
    }
  }
  for (const x of policy.markers) {
    assert(x >= c.keys[0].x && x <= c.keys.at(-1)!.x)
    marker = Math.max(marker, Math.abs(sample(c, x) - sample(result, x)))
  }
  assert(marker <= policy.markerTolerance)
  return freeze({
    ...result,
    loss: { maximum, at, marker, removed: c.keys.length - result.keys.length },
  })
}
/** Specify cubic spans with incoming and outgoing slopes per axis unit. */
function hermite(keys: readonly CurveKey[], axis?: string, unit?: string) {
  return keyframes(keys, axis, unit, 'hermite')
}
/** Interpolate samples with cubic tangents derived from neighbouring keys. */
function catmullRom(keys: readonly CurveKey[], axis?: string, unit?: string) {
  assert(keys.length > 1)
  return hermite(
    keys.map((k, i) => {
      const a = keys[i - 1] ?? k,
        b = keys[i + 1] ?? k,
        m = (b.y - a.y) / (b.x - a.x)
      return { ...k, inSlope: m, outSlope: m }
    }),
    axis,
    unit,
  )
}
/** A uniform cubic span, or a clamped spline specified by its degree and knot vector. */
function bspline(a: number, b: number, c: number, d: number): Curve
function bspline(controls: readonly number[], knots: readonly number[], degree: number): Curve
function bspline(
  a: number | readonly number[],
  b: number | readonly number[],
  c: number,
  d?: number,
): Curve {
  if (typeof a === 'number' && typeof b === 'number' && d !== undefined)
    return hermite([
      { x: 0, y: (a + 4 * b + c) / 6, outSlope: (c - a) / 2 },
      { x: 1, y: (b + 4 * c + d) / 6, inSlope: (d - b) / 2 },
    ])
  assert(typeof a !== 'number' && typeof b !== 'number')
  const controls = a,
    knots = b,
    degree = c,
    n = controls.length
  assert(
    Number.isInteger(degree) &&
      degree >= 1 &&
      degree <= 3 &&
      n > degree &&
      knots.length === n + degree + 1,
  )
  assert(
    controls.every(Number.isFinite) &&
      knots.every((v, i) => Number.isFinite(v) && (!i || v >= knots[i - 1])),
  )
  assert(knots[0] === knots[degree] && knots[n] === knots.at(-1))
  for (let i = 0; i < n; i++) assert(knots[i + degree + 1] > knots[i])
  for (let i = degree + 1; i < n - degree; i++) assert(knots[i + degree] > knots[i])
  // De Boor evaluated with a derivative in the same recursion. At a repeated
  // knot each adjacent interval contributes its own one-sided derivative.
  function at(span: number, x: number) {
    const v = controls.slice(span - degree, span + 1),
      s = Array<number>(degree + 1).fill(0)
    for (let r = 1; r <= degree; r++)
      for (let j = degree; j >= r; j--) {
        const k = span - degree + j,
          width = knots[k + degree - r + 1] - knots[k],
          t = (x - knots[k]) / width
        s[j] = (1 - t) * s[j - 1] + t * s[j] + (v[j] - v[j - 1]) / width
        v[j] = (1 - t) * v[j - 1] + t * v[j]
      }
    return { y: v[degree], slope: s[degree] }
  }
  const keys: CurveKey[] = []
  for (let i = degree; i < n; i++) {
    const l = knots[i],
      r = knots[i + 1]
    if (l === r) continue
    const left = at(i, l),
      right = at(i, r)
    if (keys.length) keys[keys.length - 1] = { ...keys.at(-1)!, outSlope: left.slope }
    else keys.push({ x: l, y: left.y, outSlope: left.slope })
    keys.push({ x: r, y: right.y, inSlope: right.slope })
  }
  return hermite(keys)
}
/** Interpolate all samples, or reduce linear samples and report the signed residual per key. */
function fit(keys: readonly CurveKey[], axis = 's', unit = 'ratio', tolerance?: number) {
  const fitted =
    tolerance === undefined
      ? catmullRom(keys, axis, unit)
      : simplify(keyframes(keys, axis, unit), tolerance)
  const residuals = keys.map(({ x, y }) => sample(fitted, x) - y)
  const maxError = residuals.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
  return freeze({ ...fitted, residuals, maxError })
}
export const curve = {
  /** Construct a unit-labelled curve from strictly ordered finite keys. */
  keyframes,

  /** Evaluate a clamped polynomial or a rational Bézier after inverting its monotone axis. */
  sample,

  /** Integrate polynomial spans and optionally report units, roundoff estimate and tolerance status. */
  integral,
  /** Enumerate monotone clock spans including all interior cubic extrema. */
  spans,
  /** Invert one monotone interval with explicit stop handling. */
  invert,

  /** Read a left or right derivative, with zero derivative on held tails. */
  derivative,

  /** Capture linear keys at explicitly ordered original-axis coordinates. */
  resample,

  /** Reduce linear keys within tolerance, retaining locks and optionally bounding marker error. */
  simplify,

  /** Interpolate cubic spans from separate incoming and outgoing slopes per axis unit. */
  hermite,
  /** Estimate endpoint and interior tangents from neighbouring secants. */
  catmullRom,
  /** Hold one value across the entire axis. */
  constant: (y: number, axis?: string, unit?: string) => keyframes([{ x: 0, y }], axis, unit),
  /** Interpolate between two distinct ordered keys. */
  linear: (a: CurveKey, b: CurveKey, axis?: string, unit?: string) => keyframes([a, b], axis, unit),
  /** Hold each key value up to the next key. */
  step: (keys: readonly CurveKey[], axis?: string, unit?: string) => keyframes(keys, axis, unit, 'step'),
  /** Interpolate scalar controls or invert a monotone positive-weight Bézier time coordinate. */
  bezier,
  /** Construct one cubic span or a clamped spline of degree one to three with nondecreasing knots. */
  bspline,

  /** Fit samples and report residuals and the largest sampled absolute error. */
  fit,
  /** Apply a symmetric triangular filter without moving endpoints or locks. */
  smooth: (c: Curve, radius = 1) => {
    assert(Number.isSafeInteger(radius) && radius >= 0 && radius <= 4096)
    return keyframes(
      c.keys.map((k, i, ks) =>
        !i || i === ks.length - 1 || k.locked
          ? k
          : {
              ...k,
              y: (() => {
                let sum = 0,
                  w = 0
                for (let j = Math.max(0, i - radius); j <= Math.min(i + radius, ks.length - 1); j++) {
                  const weight = radius + 1 - Math.abs(i - j)
                  sum += weight * ks[j].y
                  w += weight
                }
                return sum / w
              })(),
            },
      ),
      c.axis,
      c.unit,
      c.mode,
    )
  },
  /** Reflect a continuous curve about its domain midpoint and reverse its tangents. */
  reverse(c: Curve) {
    assert(c.mode !== 'step')
    const sum = c.keys[0].x + c.keys.at(-1)!.x
    return keyframes(
      [...c.keys]
        .reverse()
        .map((k) => ({ ...k, x: sum - k.x, inSlope: -(k.outSlope ?? 0), outSlope: -(k.inSlope ?? 0) })),
      c.axis,
      c.unit,
      c.mode,
    )
  },
  /** Shift and positively scale the domain while preserving physical slopes. */
  remap(c: Curve, offset: number, scale: number) {
    assert(scale > 0)
    return keyframes(
      c.keys.map((k) => ({
        ...k,
        x: offset + k.x * scale,
        inSlope: (k.inSlope ?? 0) / scale,
        outSlope: (k.outSlope ?? 0) / scale,
      })),
      c.axis,
      c.unit,
      c.mode,
    )
  },
  /** Cut a span inside the keyed domain and derive endpoint values and tangents. */
  trim(c: Curve, l: number, r: number) {
    assert(l < r && l >= c.keys[0].x && r <= c.keys.at(-1)!.x)
    const edge = (x: number) =>
      c.keys.find((k) => k.x === x) ?? {
        x,
        y: sample(c, x),
        inSlope: derivative(c, x),
        outSlope: derivative(c, x),
      }
    return keyframes(
      [edge(l), ...c.keys.filter((k) => k.x > l && k.x < r), edge(r)],
      c.axis,
      c.unit,
      c.mode,
    )
  },
  /** Join compatible curves at a shared endpoint value. */
  concat(a: Curve, b: Curve) {
    assert(
      a.axis === b.axis && a.unit === b.unit && a.mode === b.mode && a.keys.at(-1)!.y === b.keys[0].y,
    )
    const end = a.keys.at(-1)!
    return keyframes(
      [
        ...a.keys.slice(0, -1),
        { ...end, outSlope: b.keys[0].outSlope ?? 0 },
        ...b.keys.slice(1).map((k) => ({ ...k, x: end.x + (k.x - b.keys[0].x) })),
      ],
      a.axis,
      a.unit,
      a.mode,
    )
  },
  /** Mix matching linear, Hermite or step curves on the union of both key sets. */
  blend(a: Curve, b: Curve, t: number) {
    assert(a.axis === b.axis && a.unit === b.unit && a.mode === b.mode && t >= 0 && t <= 1)
    return keyframes(
      [...new Set([...a.keys, ...b.keys].map((k) => k.x))]
        .sort((x, y) => x - y)
        .map((x) => ({
          x,
          y: (1 - t) * sample(a, x) + t * sample(b, x),
          ...(a.mode === 'hermite'
            ? {
                inSlope: (1 - t) * derivative(a, x, 'left') + t * derivative(b, x, 'left'),
                outSlope: (1 - t) * derivative(a, x) + t * derivative(b, x),
              }
            : {}),
          ...([a, b].some((c) => c.keys.some((k) => k.x === x && k.locked)) ? { locked: true } : {}),
        })),
      a.axis,
      a.unit,
      a.mode,
    )
  },
}
