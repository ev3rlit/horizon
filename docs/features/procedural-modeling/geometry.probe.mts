// Run with node --import tsx --test docs/features/procedural-modeling/geometry.probe.mts
// These tests describe the current boundaries, including cases which a future solid validator may reject.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bakeModel,
  bakeModelResult,
  box,
  compileModel,
  compileModelResult,
  instancesFrom,
  model,
  plane,
  translate,
} from '../../../packages/engine/src/modeling/index.ts'
import { compileScene, geometry, scene } from '../../../packages/engine/src/scene/index.ts'
import { extrudeMesh } from '../../../packages/rendering/src/scene/shapes.ts'
import { tessellateShape } from '../../../packages/scene/src/modeling.ts'

const base = box([10, 4, 6])
const plan = compileModel(model(base))

test('the box survives JSON and scene linking, but model3d v1 rejects role and bevel', () => {
  const saved = JSON.parse(JSON.stringify(plan.ir))
  assert.deepEqual(compileModel(saved), plan)
  assert.deepEqual(compileScene(scene(geometry('crate', saved))).resources[0].model, plan)
  for (const part of [
    { ...base, role: 'armor' },
    { kind: 'bevel', amount: 0.2, parts: [base] },
  ]) {
    assert.equal(compileModelResult({ ...saved, parts: [part] }).ok, false)
  }
})

test('one shape, two placements, one tessellation per bake, two source ranges', () => {
  const pair = compileModel(model(base, translate(12, 0, 0, base)))
  assert.equal(pair.shapes.length, 1)
  let calls = 0
  const mesh = bakeModel(pair, (shape) => {
    calls++
    return tessellateShape(shape)
  })
  assert.equal(calls, 1)
  assert.deepEqual(mesh.ranges, [
    { first: 0, count: 36, source: ['parts', 0] },
    { first: 36, count: 36, source: ['parts', 1, 'parts', 0] },
  ])
  const moved = compileModel(model(plane(), ...pair.ir.parts))
  assert.deepEqual(moved.instances[1].source, ['parts', 1])
  assert.deepEqual(moved.instances[0].source, pair.instances[0].source)
  assert.equal(moved.shapes[moved.instances[0].shape].kind, 'plane')
  const placed = instancesFrom(plan, [
    { id: 'left', position: [0, 0, 0] },
    { id: 'right', position: [12, 0, 0] },
  ])
  assert.equal(placed.shapes, plan.shapes)
  assert.deepEqual(
    placed.instances.map((i) => i.site),
    ['left', 'right'],
  )
  assert.deepEqual(placed.instances[0].source, placed.instances[1].source)
})

test('the Three.js box has 24 attribute rows at 8 distinct positions and 12 triangles', () => {
  const surface = tessellateShape(base)
  const p = Array.from(surface.position)
  const unique = new Set(
    Array.from({ length: p.length / 3 }, (_, i) => p.slice(i * 3, i * 3 + 3).join()),
  )
  assert.deepEqual([p.length / 3, unique.size, surface.index!.length / 3], [24, 8, 12])
  assert.equal(bakeModel(plan, tessellateShape).position.length / 3, 36)
})

test('a shared edge and two disconnected edges can bake to identical buffers and ranges', () => {
  const quad = compileModel(model(plane()))
  const vertices = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
  ]
  const draw = (points: number[][], index: number[]) =>
    bakeModel(quad, () => ({
      position: points.flat(),
      normal: points.flatMap(() => [0, 0, 1]),
      index,
    }))
  const connected = draw(vertices, [0, 1, 2, 0, 2, 3])
  const detached = draw([...vertices, vertices[0], vertices[2]], [0, 1, 2, 4, 5, 3])
  assert.deepEqual(connected, detached)
})

test('buffer validation catches an invalid index but permits a zero-area triangle', () => {
  const attempt = (index: number[]) =>
    bakeModelResult(plan, () => ({
      position: [0, 0, 0, 1, 0, 0, 0, 1, 0],
      normal: [0, 0, 1, 0, 0, 1, 0, 0, 1],
      index,
    }))
  assert.ok(attempt([0, 1, 1]).ok)
  const bad = attempt([0, 1, 3])
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'model.index')
  assert.deepEqual(bad.error.path, ['parts', 0])
})

test('a bevel changes the answer to “up” depending on the threshold', () => {
  const { positions: p, indices } = extrudeMesh('crate', {
    points: [
      [-5, -2],
      [5, -2],
      [5, 2],
      [-5, 2],
    ],
    length: 6,
    bevel: 0.2,
  })
  const up: number[] = []
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = Array.from(indices.subarray(i, i + 3), (index) => index * 3)
    const edge = (v: number) => [0, 1, 2].map((axis) => p[v + axis] - p[a + axis])
    const [x, y, z] = edge(b)
    const [u, v, w] = edge(c)
    const ny = z * u - x * w
    up.push(ny / Math.hypot(y * w - z * v, ny, x * v - y * u))
  }
  assert.equal(up.length, 28)
  assert.equal(Math.max(...p.filter((_, i) => i % 3 === 1)), 2)
  assert.equal(up.filter((n) => n > 0).length, 6)
  assert.equal(up.filter((n) => n >= 1 - 1e-6).length, 2)
})
