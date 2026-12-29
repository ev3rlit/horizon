import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../src/index'
import { sceneData, sceneHost } from '../src/host'
import {
  frame,
  environmentSlots,
  surfaces,
  geometry,
  bilinearResolve,
  simpleToneMap,
  present,
} from '../src/features'
import {
  point,
  field,
  surface,
  color,
  defineMaterial,
  type Field,
  bakeMaterial,
  materialBake,
} from '../src/features/material'
import {
  patternDistance as distance,
  patternPoint as transform,
} from '../src/features/material/patterns'
import { materialSampler } from '../src/features/material/sample'
import { run, setup } from './host-kit'

function read(f: Field) {
  const sample = materialSampler(
    surface.of({ color: color.scale([1, 1, 1], field.add(2, f)), relief: f, depth: 1 }),
  )
  return (x: number, y: number) => {
    const p = sample(x, y, 1e-6)
    return { d: p.color[0] - 2, dx: p.slope.g[0], dy: p.slope.g[1] }
  }
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b)
const square = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
] as const

test('metric primitives return signed lengths and analytic gradients down to submillimetre corners', () => {
  const circle = read(distance.circle(0.3).field)
  near(circle(0, 0).d, -0.3)
  const edge = circle(0.3, 0.4)
  near(edge.d, 0.2)
  near(edge.dx, 0.6)
  near(edge.dy, 0.8)
  const box = read(distance.box([0.2, 0.1]).field)
  near(box(0.20003, 0.10004).d, 0.00005)
  near(box(0, 0).d, -0.1)
  const pill = read(distance.capsule([0, 0], [0.2, 0], 0.04).field)
  near(pill(0.1, 0).d, -0.04)
  near(pill(0.23, 0.04).d, 0.01)
  near(read(distance.capsule([0, 0], [0, 0], 0.2).field)(0.3, 0.4).d, 0.3)
  assert.throws(() => distance.circle(-0.2))
  assert.throws(() => distance.box([0, 0.1]))
})

test('polygon parity handles horizontal edges, winding and re-entrant corners', () => {
  const vertices = [
    [0, 0],
    [1, 0],
    [1, 0.4],
    [0.4, 0.4],
    [0.4, 1],
    [0, 1],
  ] as const
  for (const input of [vertices, vertices.toReversed()]) {
    const polygon = read(distance.polygon(input).field)
    near(polygon(0.2, 0.4).d, -0.2)
    near(polygon(0.6, 0.7).d, 0.2)
    near(polygon(0.3, 0.3).d, -Math.SQRT2 * 0.1)
    near(polygon(-0.1, 0.4).d, 0.1)
    near(polygon(1, 0).d, 0)
    near(polygon(1.3, 0.8).d, 0.5)
  }
  assert.throws(() =>
    distance.polygon([
      [0, 0],
      [1, 1],
      [0, 1],
      [1, 0],
    ]),
  )
  assert.throws(() =>
    distance.polygon([
      [0, 0],
      [1, 1],
      [0, 0],
    ]),
  )
  assert.throws(() =>
    distance.polygon([
      [0, 0],
      [1, 0],
      [1, 0],
      [0, 1],
    ]),
  )
})

test('affine Jacobians, pivots, reflections and half-open repeats compose including negative cells', () => {
  const at = point.world()
  const turned = transform.rotate(at, Math.PI / 2, [0.2, 0.2])
  const reflected = transform.reflect(turned, 'x', 0.2)
  const x = read(field.coordinate('x', reflected))
  near(x(0.4, -0.2).d, -0.2)
  near(x(0.4, -0.2).dy, 1)
  near(read(field.coordinate('y', turned))(0.4, 0.1).d, 0.4)
  const repeated = transform.repeat(transform.translate(at, [0.05, 0]), [0.3, 0.5])
  const coordinate = read(field.coordinate('x', repeated))
  near(coordinate(-0.61, 0).d, 0.04)
  near(coordinate(0.29, 0).d, 0.04)
  near(coordinate(0.29, 0).dx, 1)
  const y = read(field.coordinate('y', repeated))
  near(y(0, -0.25).d, -0.25)
  near(y(0, 0.25).d, -0.25)
  assert.throws(() => transform.affine(at, [1, 2, 2, 4]))
  assert.throws(() => transform.repeat(at, [0, 1]))
})

test('Boolean, affine and warped distances keep distinct metric guarantees through composition', () => {
  const at = point.world()
  const disk = distance.circle(0.1)
  const scaled = distance.circle(0.2, [0, 0], transform.affine(at, [2, 0, 0, 2]))
  assert.equal(scaled.guarantee, 'exact')
  near(read(scaled.field)(0.12, 0).d, 0.02)
  const ellipse = distance.circle(0.2, [0, 0], transform.affine(at, [2, 0, 0, 1]))
  assert.equal(ellipse.guarantee, 'bound')
  near(read(ellipse.field)(0, 0.4).d, 0.1)
  const box = distance.box([0.2, 0.2])
  const union = distance.union(box, disk),
    cut = distance.difference(box, disk)
  assert.equal(union.guarantee, 'bound')
  near(read(distance.intersection(box, disk).field)(0.15, 0).d, 0.05)
  near(read(cut.field)(0.15, 0).d, -0.05)
  near(read(cut.field)(0, 0).d, 0.1)
  near(read(distance.offset(disk, 0.01).field)(0.11, 0).d, 0)
  near(read(distance.outline(disk, 0.02))(0.1, 0).d, 1)
  near(read(distance.outline(disk, 0.02))(0.12, 0).d, 0)
  assert.throws(() => distance.outline(cut, 0.01))
  near(read(distance.outline(cut, 0.01, 'conservative'))(0.1, 0).d, 1)
  const untrusted = [point.uv(), point.warp(at, [0.1, 0, 0]), transform.repeat(at, [1, 1])]
  for (const chart of untrusted) {
    const shape = distance.circle(0.2, [0, 0], chart)
    assert.equal(distance.union(shape, box).guarantee, 'signOnly')
    assert.throws(() => distance.offset(shape, 0.1, 'conservative'))
    assert.throws(() => distance.outline(shape, 0.1, 'conservative'))
    assert.throws(() => distance.smoothUnion(shape, box, 0.1, 'conservative'))
  }
  near(read(distance.inside(distance.signOnly(field.coordinate('x'))))(-0.02, 0).d, 1)
})

test('all patterns feed both the shared CPU sampler and recording-device shader paths', async () => {
  const at = transform.rotate(point.world(), 0.7)
  const plate = distance.polygon(square, at)
  const stud = distance.capsule([0.2, 0], [0, 0.2], 0.04, at)
  const repeated = transform.repeat(transform.reflect(at, 'x'), [0.3, 0.2])
  const shape = distance.smoothUnion(plate, stud, 0.05)
  const relief = distance.outline(shape, 0.01, 'conservative')
  const roughness = distance.inside(distance.circle(0.06, [0, 0], repeated))
  const made = surface.of({ relief, roughness, depth: 0.002 })
  const grid = { width: 16, height: 16, extentM: [1, 1] as const }
  const tile = bakeMaterial(made, grid)
  assert.ok(tile.planes.every((plane) => plane.every(Number.isFinite)))
  const baked = materialBake('bands', made, { ...grid, mode: 'bake' })
  const document = render.define(
    'patterns',
    sceneData({ textureSize: 32 }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    baked.feature,
    defineMaterial('red', made),
    defineMaterial('blue', baked.surface),
  )
  for (const compute of [true, false]) {
    const kit = setup({ recording: { compute }, modules: [sceneHost()] })
    try {
      const view = await kit.view({ document })
      run(view)
      assert.ok(kit.work(compute ? 'geometry.drawEarly' : 'geometry.draw').length)
    } finally {
      kit.renderer.dispose()
    }
  }
})
