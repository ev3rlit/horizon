// This is the design oracle, not the product evaluator. It intentionally does not
// compile the future source with workshop@4. Keep this independent in 03 and 05.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compileModelSource,
  modelSourceSchema,
  workshopV3,
} from '../../../../../../packages/engine/src/modeling/index.ts'
const raw = JSON.parse(readFileSync(new URL('./joint.source.json', import.meta.url), 'utf8'))
const [network, change, place] = raw.program.compose.map((c: { options: unknown }) => c.options)
type V = [number, number, number]
type Patch = {
  id: string
  net: string[][]
  segments: [number, number]
  uv: [number, number, number, number]
}
const [left, right]: Patch[] = network.patches
const plus = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: V, n: number): V => [a[0] * n, a[1] * n, a[2] * n]
const delta = (a: V, b: V) => plus(a, scale(b, -1))
const cross = ([x, y, z]: V, [u, v, w]: V): V => [y * w - z * v, z * u - x * w, x * v - y * u]
const unit = (a: V) => scale(a, 1 / Math.hypot(...a))
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, [a, b].join(' vs '))
function equal(a: V, b: V) {
  a.forEach((n, k) => near(n, b[k]))
}
// de Casteljau over the declared control net, compared against closed forms.
function point(key: string): V {
  return plus(network.points[key], scale(change.delta, change.weights[key] ?? 0))
}
function curve(row: V[], t: number): V {
  if (row.length === 1) return row[0]
  return curve(
    row.slice(1).map((q, i) => plus(scale(row[i], 1 - t), scale(q, t))),
    t,
  )
}
const rows = (p: Patch) => p.net.map((r) => r.map(point))
const at = (p: Patch, u: number, v: number) =>
  curve(
    rows(p).map((row) => curve(row, u)),
    v,
  )
const derivative = (row: V[]) => row.slice(1).map((q, i) => scale(delta(q, row[i]), row.length - 1))
function seam(p: Patch, t: number) {
  const v = p === left ? t : 1 - t
  const net = rows(p)
  const du = curve(
    net.map((r) => derivative(r)[2]),
    v,
  )
  const dv = curve(derivative(net.map((r) => r[3])), v)
  const duu = curve(
    net.map((r) => derivative(derivative(r))[1]),
    v,
  )
  const dvv = curve(derivative(derivative(net.map((r) => r[3]))), v)
  return { point: at(p, 1, v), n: unit(cross(du, dv)), duu, dvv }
}

test('The v1 envelope round-trips and an explicit older library rejects the new vocabulary', () => {
  assert.deepEqual(modelSourceSchema.parse(parse(stringify(raw))), raw)
  const legacy = compileModelSource(raw, workshopV3)
  if (legacy.ok) assert.fail('wrong library accepted')
  assert.equal(legacy.error.code, 'model.library')
  assert.deepEqual(legacy.error.path, ['library'])
  assert.equal(raw.library, 'workshop@4')
  assert.deepEqual(raw.outputs, [place.id])
  assert.deepEqual(
    raw.program.compose.map((c: { use: string }) => c.use),
    ['surface.network@1', 'surface.offset@1', 'part.place@1'],
  )
  assert.equal(place.input, change.id)
  assert.equal(change.input, network.id)
  assert.deepEqual(place.position, [0, 0, 0])
})

test('Reversed edges share nine positions but not a UV- or triangle-derived address', () => {
  assert.deepEqual(network.seams, [
    { id: 'crown', a: ['left', 'u1'], b: ['right', 'u1'], reverse: true, continuity: 'G2' },
  ])
  assert.deepEqual(
    left.net.map((r) => r[3]),
    right.net.map((r) => r[3]).reverse(),
  )
  assert.deepEqual(
    [left.segments, right.segments],
    [
      [8, 4],
      [8, 8],
    ],
  )
  const n = Math.max(left.segments[1], right.segments[1])
  const columns = left.segments[0] + right.segments[0]
  assert.equal((columns + 1) * (n + 1), 153)
  assert.equal(2 * columns * n, 256)
  for (let k = 0; k <= n; k++) {
    const t = k / n
    equal(at(left, 1, t), at(right, 1, 1 - t))
    equal(at(left, 1, t), [0, t, 0.05 * t * t])
  }
  near(1000 * (0.5 * (at(left, 1, 0)[2] + at(left, 1, 0.25)[2]) - at(right, 1, 0.875)[2]), 0.78125)
  assert.ok(Math.hypot(...delta(at(left, 1, 0), at(right, 1, 0))) > 1)
})

test('The 12 mm edit changes one outer column and leaves the first two boundary derivatives continuous', () => {
  for (let i = 0; i <= 8; i++)
    for (let j = 0; j <= 8; j++) {
      const u = i / 8,
        v = j / 8,
        x = 1 - u
      equal(at(left, u, v), [-x - 0.012 * x ** 3, v, 0.5 * x ** 2 + 0.05 * v ** 2])
      equal(at(right, u, v), [x, 1 - v, 0.5 * x ** 2 + 0.05 * (1 - v) ** 2])
    }
  for (let i = 0; i <= 64; i++) {
    const t = i / 64
    for (const side of [left, right]) {
      const s = seam(side, t)
      equal(s.point, [0, t, 0.05 * t * t])
      equal(s.n, unit([0, -0.1 * t, 1]))
      equal(s.duu, [0, 0, 1])
      equal(s.dvv, [0, 0, 0.1])
    }
  }
})

test('Position, tangent and curvature failures can be isolated at the first sample', () => {
  // At y=0 the two tangent axes are orthonormal. Alter one Bernstein column
  // of z by d. End value, slope and second derivative use different stencils.
  const r = rows(right)[3]
  function perturb(column: number, d: number) {
    const p = r.map((q, i) => plus(q, [0, 0, i === column ? d : 0]))
    const du = derivative(p)[2],
      duu = derivative(derivative(p))[1]
    return {
      mm: 1000 * p[3][2],
      degrees: Math.abs((Math.atan2(du[2], Math.abs(du[0])) * 180) / Math.PI),
      normalCurvature: duu[2],
    }
  }
  near(perturb(3, 0.00006).mm, 0.06)
  const kink = perturb(2, 0.002)
  near(kink.mm, 0)
  assert.ok(kink.degrees > 0.34 && kink.degrees < 0.35)
  const bend = perturb(1, 0.01)
  near(bend.mm, 0)
  near(bend.degrees, 0)
  near(bend.normalCurvature, 1.06)
})

test('Nearest-rank p95 and API grouping do not average away a failed backend', () => {
  function rank(a: number[]) {
    return a.toSorted((x, y) => x - y)[Math.ceil(a.length * 0.95) - 1]
  }
  function session(low: number, high: number, n: number, bad: number) {
    return rank(
      Array(n - bad)
        .fill(low)
        .concat(Array(bad).fill(high)),
    )
  }
  assert.equal(session(16, 36, 600, 30), 16)
  assert.equal(session(16, 36, 600, 31), 36)
  assert.equal(session(95, 123, 30, 1), 95)
  assert.equal(session(95, 123, 30, 2), 123)
  const medians = [
    [18, 20, 21],
    [23, 18, 22],
  ].map((a) => a.toSorted((x, y) => x - y)[1])
  assert.deepEqual(medians, [20, 22])
  assert.equal(
    medians.every((n) => n <= 20),
    false,
  )
})
