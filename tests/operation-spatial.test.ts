import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import { field } from '../packages/engine/src/operation/index.js'
import {
  compile,
  execute,
  fields,
  inputs,
  collection,
  math,
  transform as t,
  vector as v,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { type Result } from '../packages/engine/src/result.js'
function get<T>(result: Result<T>) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
test('model queries are pure in a tracked row and a compiled binding cannot be changed', () => {
  const registry = v.vectorPorts
  const entry = registry.model_vector_vec3
  const schema = { samples: z.array(z.object({ id: z.number(), width: z.number() })) }
  const total = collection.sum(inputs(schema).samples, v.x(v.vec3(field<number>('width'), 1, 2)))
  const plan = get(compile(total, { inputs: schema }))
  assert.ok(Object.isFrozen(entry))
  assert.equal(compile(total, { inputs: schema, ports: { model_vector_vec3: { ...entry } } }).ok, false)
  const table = rows.track([
    { id: 1, width: 4 },
    { id: 2, width: 8 },
  ])
  const session = get(plan.open({ inputs: { samples: table } }))
  try {
    assert.equal(session.mode.kind, 'incremental')
    assert.equal(session.read(), 12)
    table.commit([{ id: 2, patch: { width: 6 } }])
    assert.equal(session.read(), 10)
  } finally {
    session.dispose()
  }
})
function run<T>(expr: Operation<T>) {
  return get(execute(get(compile(expr)), { inputs: {} }))
}
function close(a: readonly number[], b: readonly number[]) {
  assert.equal(a.length, b.length)
  a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-10, JSON.stringify({ a, b })))
}

test('vector DSL composes dimensions, projections and component arithmetic', () => {
  const a = v.vec3(2, -1, 2),
    b = v.vec3(3, 0, 0)
  assert.equal(run(v.length(a)), 3)
  assert.equal(run(v.distance(a, b)), Math.sqrt(6))
  assert.equal(run(v.dot(a, b)), 6)
  close(run(v.add(a, b)), [5, -1, 2])
  close(run(v.cross(a, b)), [0, 6, 3])
  close(run(v.normalize(a)), [2 / 3, -1 / 3, 2 / 3])
  close(run(v.lerp(a, b, 0.5)), [2.5, -0.5, 1])
  close(run(v.project(a, b)), [2, 0, 0])
  close(run(v.reflect(a, b)), [-2, -1, 2])
  assert.equal(run(v.angle([0, 1], v.vec2(2, 0))), Math.PI / 2)
  const p = v.vec4(2, 4, 6, 8)
  close(run(v.divide(v.multiply(p, p), p)), [2, 4, 6, 8])
  close(run(v.subtract(v.scale(p, 0), p)), run(v.negate(p)))
  assert.deepEqual(run(fields({ x: v.x(p), y: v.y(p), z: v.z(p), w: v.w(p) })), {
    x: 2,
    y: 4,
    z: 6,
    w: 8,
  })
  close(run(v.spherical(2, Math.PI / 2, 0)), [0, 0, 2])
  close(run(v.polar(3, Math.PI / 2)), [0, 3])
})
test('radial pattern survives serialization and re-evaluates typed input over collection rows', () => {
  const schema = { radius: z.number().positive() }
  const expr = collection.map(collection.range(0, 4), (i) =>
    t.point(
      t.translate([i, 0, 0]),
      v.cylindrical(inputs(schema).radius, math.radians(math.multiply(i, 90)), 1),
    ),
  )
  const doc = get(compile(expr, { inputs: schema })).document
  const p = get(compile(JSON.parse(JSON.stringify(doc)) as typeof doc, { inputs: schema }))
  for (const radius of [2, 6]) {
    const pts = get(execute(p, { inputs: { radius } }))
    close(pts[1], [2, 0, radius])
    close(pts[2], [3, -radius, 0])
  }
})
test('affine maps distinguish point, direction, normal, reflection and inverse', () => {
  const m = t.compose(t.translate([1, 2, 3]), t.rotateZ(Math.PI / 2), t.scale([2, 3, 1]))
  close(run(t.point(m, [1, 0, 0])), [1, 4, 3])
  close(run(t.direction(m, [1, 0, 0])), [0, 2, 0])
  close(run(t.normal(m, [1, 1, 0])), [-2 / Math.sqrt(13), 3 / Math.sqrt(13), 0])
  close(run(t.point(t.inverse(m), t.point(m, [4, 5, 6]))), [4, 5, 6])
  close(run(t.point(t.mirror([1, 0, 0], 2), [5, 1, 0])), [-1, 1, 0])
  close(run(t.point(t.lookAt([0, 0, 0], [1, 0, 0], [0, 1, 0]), [0, 0, 1])), [1, 0, 0])
  close(run(t.point(t.align([1, 0, 0], [-1, 0, 0], [0, 1, 0]), [1, 0, 0])), [-1, 0, 0])
  close(
    run(t.point(t.compose(t.identity(), t.rotateY(Math.PI), t.rotateX(Math.PI)), [1, 2, 3])),
    [-1, -2, 3],
  )
})
test('invalid dimensions, zero divisors and singular transforms reject', () => {
  for (const expr of [
    v.normalize([0, 0]),
    v.divide([1, 2], [0, 2]),
    v.cross([1, 2], [3, 4]),
    v.add([1, 2], [1, 2, 3]),
    v.z([1, 2]),
    t.normal(t.scale(0), [0, 1, 0]),
    t.inverse(t.scale([1, 0, 1])),
    t.lookAt([0, 0, 0], [0, 1, 0], [0, 1, 0]),
  ])
    assert.equal(execute(get(compile(expr)), { inputs: {} }).ok, false)
})
