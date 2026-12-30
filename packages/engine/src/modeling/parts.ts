/** Build ordinary workshop@4 module expressions. Distances are in mm, angles in radians. */
import type { ModelGroupPart } from './assembly-source.js'

/** A literal, variable reference or nested modeling expression. */
export type ModelTerm = number | string | boolean | ModelTerm[]
/** Three coordinates or three rotation angles as modeling expressions. */
export type ModelPoint = readonly [ModelTerm, ModelTerm, ModelTerm]
/** A cross-section centre followed by two semi-axes perpendicular to the sweep. */
export type ModelSection = readonly [ModelTerm, ModelTerm, ModelTerm, ModelTerm, ModelTerm]

const pi = Math.PI,
  tau = 2 * pi
const origin: ModelPoint = [0, 0, 0],
  across: ModelPoint = [0, 0, -pi / 2]
function subdivisions(n: number, min = 1) {
  if (!Number.isInteger(n) || n < min || n > 4096)
    throw new RangeError('Invalid modeling subdivision count')
}

/** Declare a length control in millimetres with a default value and a step. */
export function millimetres(label: string, min: number, value: number, max: number, step = 1) {
  if (
    !label ||
    ![min, value, max, step].every(Number.isSafeInteger) ||
    min > value ||
    value > max ||
    step <= 0 ||
    (value - min) % step !== 0
  )
    throw new RangeError('Invalid length control')
  return { label, type: 'length.mm' as const, min, max, step, default: value }
}

/** Form a list of evaluated terms in a modeling expression. */
export const list = (...items: ModelTerm[]): ModelTerm[] => ['list', ...items]
const points = (path: readonly (readonly ModelTerm[])[]) => list(...path.map((p) => list(...p)))

/** Combine nested geometry expressions into a single prototype. */
export const parts = (...items: ModelTerm[]): ModelTerm[] => ['parts', ...items]

/** Make a rectangular pad with optional corner radius, bevel and rotation. */
export function pad(
  role: string,
  at: ModelPoint,
  size: ModelPoint,
  radius: ModelTerm = 0,
  bevel: ModelTerm = 0,
  turn: ModelPoint = origin,
) {
  return ['make', 'pad', role, list(...at), list(...size), radius, bevel, list(...turn)]
}

/** Revolve a closed radius-height profile, by default about X. */
export function spin(
  role: string,
  at: ModelPoint,
  profile: readonly (readonly ModelTerm[])[],
  n = 64,
  turn = across,
) {
  subdivisions(n, 3)
  if (profile.length < 3 || profile.some((row) => row.length !== 2))
    throw new RangeError('Invalid closed profile')
  return ['make', 'spin', role, list(...at), points(profile), n, list(...turn), true]
}

/** Run a round tube through a sequence of points. */
export function tube(role: string, path: readonly ModelPoint[], radius: ModelTerm, n = 12) {
  subdivisions(n, 3)
  if (path.length < 2) throw new RangeError('A tube needs at least two points')
  return ['make', 'tube', role, points(path), radius, n]
}

/** Revolve a rectangular section to make a ring with a given axial width. */
export function ring(
  role: string,
  at: ModelPoint,
  outer: number,
  inner: number,
  width: number,
  n = 64,
  turn = across,
) {
  if (!(outer > inner && inner >= 0 && width > 0 && Number.isFinite(width) && Number.isFinite(outer)))
    throw new RangeError('Invalid ring dimensions')
  const h = width / 2
  return spin(
    role,
    at,
    [
      [inner, -h],
      [outer, -h],
      [outer, h],
      [inner, h],
    ],
    n,
    turn,
  )
}

/** Repeat an expression at equally spaced angles, starting at zero radians. */
export function repeatRadial(count: number, fn: (angle: number, index: number) => ModelTerm) {
  subdivisions(count)
  return parts(...Array.from({ length: count }, (_, i) => fn((tau * i) / count, i)))
}

/** Locate a point on a YZ circle at x, measuring the angle from +Y towards +Z. */
export function radial(x: number, r: number, a: number): ModelPoint {
  return [x, r * Math.cos(a), r * Math.sin(a)]
}

/** Compose the negative side first and the positive side second. */
export function mirrors(fn: (s: -1 | 1) => ModelTerm) {
  return parts(fn(-1), fn(1))
}

/** Define a prototype function parameterized by named inputs. */
export function definition(compose: ModelTerm, inputs: Record<string, string> = {}) {
  return { inputs, returns: 'prototype', result: { parameters: Object.keys(inputs), compose } }
}

/** Place a prototype with a stable site name, translation, scale and optional rotation. */
export const site = (
  name: string,
  position: ModelPoint = origin,
  scale: ModelPoint = [1, 1, 1],
  rotation?: ModelPoint,
) => ({
  site: [name],
  unit: 'mm',
  position: [...position],
  ...(rotation ? { rotation: [...rotation] } : {}),
  scale: [...scale],
})

/** Bind a named prototype to equally named project inputs and its placement sites. */
export function group(
  id: string,
  title: string,
  compose: ModelTerm,
  sites: ModelGroupPart['sites'] = [site('center')],
  inputs: Record<string, string> = {},
  alias = 'parts',
) {
  return {
    id,
    title,
    sites,
    definition: definition(compose, inputs),
    prototype: {
      call: alias + '.' + id,
      with: Object.fromEntries(Object.keys(inputs).map((k) => [k, { input: k }])),
    },
  }
}

/** Fold constant addition or preserve an addition in the saved module. */
export const add = (a: ModelTerm, b: ModelTerm): ModelTerm =>
  typeof a === 'number' && typeof b === 'number' ? a + b : ['+', a, b]

/** Fold constant multiplication or preserve a product in the saved module. */
export const multiply = (a: ModelTerm, b: ModelTerm): ModelTerm =>
  typeof a === 'number' && typeof b === 'number' ? a * b : ['*', a, b]

/** Sample a point expression in $u and $v on a grid, optionally reversing the U direction. */
export function sheet(role: string, columns: number, rows: number, point: ModelTerm, flip?: boolean) {
  subdivisions(columns)
  subdivisions(rows)
  const term: ModelTerm[] = ['make', 'sheet', role, columns, rows, ['fn', ['u', 'v'], point]]
  if (flip !== undefined) term.push(flip)
  return term
}

// Meridian and latitude stay in the module. Offset from the poles to retain a well-defined normal.
/** Build an ellipsoid with three editable radii and a Z-axis tilt. */
export function ellipsoid(
  role: string,
  at: ModelPoint,
  r: ModelPoint,
  tilt = 0,
  n = 28,
  poleGap = 0.0001,
) {
  if (!(poleGap > 0 && poleGap < pi)) throw RangeError('Invalid pole gap')
  subdivisions(n, 3)
  const a = multiply(tau, '$u'),
    b = multiply(pi - poleGap, add('$v', -0.5))
  const x = multiply(r[0], multiply(['cos', a], ['cos', b])),
    y = multiply(r[1], ['sin', b]),
    z = multiply(r[2], multiply(['sin', a], ['cos', b]))
  return sheet(
    role,
    n,
    Math.ceil(n * 0.625),
    list(
      add(at[0], add(multiply(Math.cos(tilt), x), multiply(-Math.sin(tilt), y))),
      add(at[1], add(multiply(Math.sin(tilt), x), multiply(Math.cos(tilt), y))),
      add(at[2], z),
    ),
  )
}

/** Interpolate elliptical sections with a Catmull-Rom profile and an optional inward fold. */
export function sweep(
  role: string,
  axis: 'y' | 'z' | 'x',
  rows: readonly ModelSection[],
  n = 40,
  steps = 4,
  cup = 0,
) {
  if (rows.length < 2) throw new RangeError('A sweep needs at least two sections')
  subdivisions(n, 3)
  subdivisions(steps)
  const last = rows.length - 1
  const sample = (offset: number) => ['at', '$path', ['min', last, ['max', 0, add('$k', offset)]]]
  const get = (i: number) =>
    ['a', 'b', 'c', 'd'].map((l) => multiply('$w' + l, ['at', '$' + l, i])).reduce(add)
  const p = [get(0), get(1), get(2)]
  const i = axis === 'x' ? 1 : 0,
    j = axis === 'z' ? 1 : 2
  p[i] = add(p[i], multiply(get(3), ['cos', '$theta']))
  p[j] = add(p[j], multiply(get(4), ['sin', '$theta']))
  // Fold the front of each ring inward for a recessed surface with its own rim.
  if (cup)
    p[j] = add(
      p[j],
      multiply(multiply(cup, get(4)), ['**', ['max', 0, multiply(-1, ['sin', '$theta'])], 4]),
    )
  return [
    'let',
    [['path', list(...rows.map((row) => list(...row)))]],
    sheet(role, n, last * steps, [
      'let',
      [
        ['s', multiply(last, '$v')],
        ['k', ['max', 0, ['min', last - 1, ['round', add('$s', -0.5)]]]],
        ['t', ['-', '$s', '$k']],
        ['tt', multiply('$t', '$t')],
        ['ttt', multiply('$tt', '$t')],
        ['a', sample(-1)],
        ['b', sample(0)],
        ['c', sample(1)],
        ['d', sample(2)],
        ['wa', multiply(-0.5, add(add('$t', multiply(-2, '$tt')), '$ttt'))],
        ['wb', add(add(1, multiply(-2.5, '$tt')), multiply(1.5, '$ttt'))],
        ['wc', add(add(multiply(0.5, '$t'), multiply(2, '$tt')), multiply(-1.5, '$ttt'))],
        ['wd', multiply(0.5, ['-', '$ttt', '$tt'])],
        ['theta', multiply(axis === 'y' ? tau : -tau, '$u')],
      ],
      list(...p),
    ]),
  ]
}

type Position = readonly [number, number, number]

/** Sample an open centripetal Catmull-Rom path, including both endpoints. */
export function curvePath(points: readonly Position[], steps: number): Position[] {
  subdivisions(steps)
  if (points.length < 2 || points.some((p) => !p.every(Number.isFinite)))
    throw new RangeError('Invalid path')
  const last = points.length - 1
  const spacing = (a: Position, b: Position) => {
    const x = a[0] - b[0],
      y = a[1] - b[1],
      z = a[2] - b[2]
    return (x * x + y * y + z * z) ** 0.25
  }
  const reflect = (p: Position, q: Position): Position => [
    2 * p[0] - q[0],
    2 * p[1] - q[1],
    2 * p[2] - q[2],
  ]
  return Array.from({ length: steps + 1 }, (_, i): Position => {
    const t = last * (i / steps)
    const j = Math.min(last - 1, Math.floor(t))
    const b = points[j],
      c = points[j + 1]
    const a = points[j - 1] ?? reflect(b, c),
      d = points[j + 2] ?? reflect(c, b)
    // Repeated stations may collapse a knot interval. Keep both tangents finite.
    const gap = spacing(b, c)
    const h = gap < 1e-4 ? 1 : gap
    const before = spacing(a, b),
      after = spacing(c, d)
    const l = before < 1e-4 ? h : before,
      r = after < 1e-4 ? h : after
    const u = t - j,
      u2 = u * u,
      u3 = u2 * u
    const at = (k: number) => {
      const slope = (c[k] - b[k]) / h
      const m = ((b[k] - a[k]) / l - (c[k] - a[k]) / (l + h) + slope) * h
      const n = (slope - (d[k] - b[k]) / (h + r) + (d[k] - c[k]) / r) * h
      return b[k] + m * u + (-3 * b[k] + 3 * c[k] - 2 * m - n) * u2 + (2 * b[k] - 2 * c[k] + m + n) * u3
    }
    return [at(0), at(1), at(2)]
  })
}
