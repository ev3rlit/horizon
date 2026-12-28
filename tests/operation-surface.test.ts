import assert from 'node:assert/strict'
import test from 'node:test'
import { z as schemaType } from 'zod'
import {
  curve,
  surface,
  compile,
  execute,
  fields,
  inputs,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { value, problem } from './support/operation.js'

const run = <T>(decl: Operation<T>) => value(execute(value(compile(decl)), {}))
const near = (a: number, b: number, tolerance = 1e-7) =>
  assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b)
const close = (a: readonly number[], b: readonly number[]) => {
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) near(a[i], b[i])
}

const origin = [0, 0, 0],
  x = [1, 0, 0],
  y = [0, 1, 0],
  z = [0, 0, 1],
  xy = [1, 1, 0]
const plane = (start = 0, end = 1) =>
  surface.patch([0, start, 0], [1, start, 0], [1, end, 0], [0, end, 0])
const section = (t: number) => curve.line([0, t, 0], [1, t, 0])

test('bilinear and tensor patches use u across each row and v along the rows', () => {
  const p = plane()
  const s = surface.bezier([
    [origin, x],
    [y, xy],
  ])
  for (const shape of [
    p,
    s,
    surface.ruled(section(0), section(1)),
    surface.loft([section(0), section(0.5), section(1)]),
  ]) {
    const r = run(
      fields({
        pos: surface.evaluate(shape, 0.2, 0.8),
        normal: surface.normal(shape, 0.1, 1),
        du: surface.tangent(shape, 0, 0),
        dv: surface.tangent(shape, 1, 0, 'v'),
        mesh: surface.tessellate(shape, 3, 4, 'hood'),
      }),
    )
    close(r.pos, [0.2, 0.8, 0])
    close(r.normal, z)
    close(r.du, x)
    close(r.dv, y)
    assert.equal(r.mesh.key, 'hood')
    assert.equal(r.mesh.positions.length, 20)
    assert.equal(r.mesh.corners.length, 72)
    assert.equal(r.mesh.uv?.length, 72)
    for (const n of r.mesh.normals!) close(n, z)
  }
  const shaped = surface.loft([section(0), curve.line([0, 0.5, 1], [1, 0.5, 1]), section(1)])
  close(run(surface.evaluate(shaped, 0.5, 0.5)), [0.5, 0.5, 1])
})

test('the rational quarter cylinder has one unit principal curvature and one zero curvature', () => {
  const row = [1, Math.SQRT1_2, 1]
  const quarter = surface.nurbs(
    [
      [x, xy, y],
      [
        [1, 0, 2],
        [1, 1, 2],
        [0, 1, 2],
      ],
    ],
    [row, row],
    2,
    1,
    [0, 0, 0, 1, 1, 1],
    [0, 0, 1, 1],
  )
  const r = run(
    fields({
      pos: surface.evaluate(quarter, 0.5, 0.75),
      normal: surface.normal(quarter, 0.5, 0.2),
      k: surface.curvature(quarter, 0.25, 0.3),
      thick: surface.evaluate(surface.offset(quarter, 0.2), 0, 1),
    }),
  )
  close(r.pos, [Math.SQRT1_2, Math.SQRT1_2, 1.5])
  close(r.normal, [Math.SQRT1_2, Math.SQRT1_2, 0])
  near(r.k.gaussian, 0)
  near(r.k.mean, -0.5)
  near(r.k.minimum, -1)
  near(r.k.maximum, 0)
  close(r.thick, [1.2, 0, 2])
})

test('full revolution welds seam and both poles with no zero-area or unmatched-edge triangles', () => {
  const profile = curve.arc(origin, 2, -Math.PI / 2, Math.PI / 2, y)
  const ball = surface.revolve(profile, origin, z)
  const r = run(
    fields({
      p: surface.evaluate(ball, 0.5, 0.25),
      n: surface.normal(ball, 0.5, 0.25),
      k: surface.curvature(ball, 0.2, 0.33),
      g: surface.tessellate(ball, 6, 12),
    }),
  )
  close(r.p, [0, 2, 0])
  close(r.n, y)
  near(r.k.gaussian, 0.25)
  assert.equal(r.g.positions.length, 62)
  assert.equal(r.g.corners.length, 360)
  const directed = new Set<string>()
  for (let i = 0; i < r.g.corners.length; i += 3) {
    const tri = r.g.corners.slice(i, i + 3)
    assert.equal(new Set(tri).size, 3)
    tri.forEach((a, j) => directed.add(a + ',' + tri[(j + 1) % 3]))
  }
  assert.equal(directed.size, 360)
  for (const pair of directed) assert.ok(directed.has(pair.split(',').reverse().join(',')))
  assert.ok(r.g.uv!.some((q) => q[1] === 1))
  assert.ok(r.g.uv!.some((q) => q[1] === 0))
})

test('Coons interpolation respects all four oriented boundaries, and a sweep follows transported axes', () => {
  const lower = curve.quadraticBezier(origin, [0.5, 0, 0.5], x)
  const upper = section(1),
    left = curve.line(origin, y),
    right = curve.line(x, xy)
  const patch = surface.coonsPatch(lower, upper, left, right)
  for (const [u, v, edge] of [
    [0.4, 0, lower],
    [0.4, 1, upper],
    [0, 0.4, left],
    [1, 0.4, right],
  ] as const) {
    close(run(surface.evaluate(patch, u, v)), run(curve.evaluate(edge, 0.4)))
  }
  const sweep = surface.sweep(curve.line(origin, x), curve.line(origin, z))
  close(run(surface.evaluate(sweep, 0.2, 0.7)), [0.2, 0, 0.7])
  const curved = surface.sweep(curve.line(origin, x), curve.arc(origin, 2, 0, Math.PI / 2), z)
  close(run(surface.evaluate(curved, 1, 1)), y)
})

test('a saved plan recomputes shared seams and tangent transitions after inputs change', () => {
  const schema = { gap: schemaType.number().positive() }
  const { gap } = inputs(schema)
  const base = plane(),
    next = surface.ruled(section(2), section(3))
  const bridge = surface.blend(base, next, gap)
  const both = surface.stitch(surface.stitch(base, bridge), next)
  const extended = surface.extend(base, 'v0', 1)
  const crop = surface.trim(extended, 0.25, 0.75, 0.25, 0.5)
  const request = fields({
    a: surface.evaluate(bridge, 0.3, 0),
    b: surface.evaluate(bridge, 0.3, 1),
    d: surface.tangent(bridge, 0.3, 0, 'v'),
    m: surface.evaluate(bridge, 0.3, 0.25),
    lo: surface.evaluate(crop, 0, 0),
    hi: surface.evaluate(crop, 1, 1),
    mesh: surface.tessellate(both, 2, 8),
  })
  const plan = value(compile(request, { inputs: schema }))
  const restored: typeof plan.document = JSON.parse(JSON.stringify(plan.document))
  const second = value(compile(restored, { inputs: schema }))
  for (const tension of [1, 0.5]) {
    const result = value(execute(second, { inputs: { gap: tension } }))
    close(result.a, [0.3, 1, 0])
    close(result.b, [0.3, 2, 0])
    close(result.d, y)
    close(result.m, [0.3, 1.15625 + 0.09375 * tension, 0])
    close(result.lo, [0.25, -0.5, 0])
    close(result.hi, [0.75, 0, 0])
    assert.equal(result.mesh.positions.length, 27)
  }
})

test('reject inconsistent nets, singular frames, disconnected seams and out-of-budget surfaces', () => {
  for (const invalid of [
    surface.bezier([[origin, x], [xy]]),
    surface.nurbs(
      [
        [origin, x],
        [y, xy],
      ],
      [
        [1, 1],
        [1, -1],
      ],
      1,
      1,
      [0, 0, 1, 1],
      [0, 0, 1, 1],
    ),
    surface.normal(surface.patch(x, x, x, x), 0, 0),
    surface.trim(plane(), 1, 0, 0, 1),
    surface.stitch(plane(), plane(2, 3)),
    surface.sweep(section(0), curve.line(origin, y), y),
    surface.coonsPatch(section(0), section(1), section(0), section(1)),
    surface.tessellate(plane(), 257, 256),
    surface.evaluate(plane(), 1.1, 0),
  ] as Operation<unknown>[])
    problem(execute(value(compile(invalid)), {}))
})
