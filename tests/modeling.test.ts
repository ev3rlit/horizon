import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  bakeModel,
  bakeModelResult,
  between,
  box,
  compileModel,
  compileModelResult,
  compose,
  cone,
  cylinder,
  defineFeature,
  disc,
  mirrorX,
  model,
  modelResult,
  modelSchema,
  paint,
  plane,
  polyhedron,
  rotate,
  scale,
  sphere,
  transform,
  translate,
  type Surface,
} from '../packages/engine/src/modeling'
import { languageTools } from '../packages/engine/src/language'
import { err, issue } from '../packages/engine/src/result'
import { standardSchemas } from '../packages/engine/src/schemas'

// A small, asymmetric indexed mesh makes winding, UV and normal mistakes observable without a GPU.
const triangle: Surface = {
  position: [0, 0, 0, 1, 0, 0, 0, 1, 1],
  normal: [0, -1, 1, 0, -1, 1, 0, -1, 1],
  uv: [0, 0, 1, 0, 0, 1],
  index: [0, 1, 2],
}
function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`)
}

test('a third-party part can be composed, serialized, inspected and recompiled unchanged', () => {
  const lantern = defineFeature(z.strictObject({ height: z.number().positive() }), ({ height }) =>
    compose(
      cylinder({ height }),
      translate(0, height / 2, 0, paint('#ffaf57', sphere({ radius: 0.12 }))),
    ),
  )
  const post = model(lantern({ height: 2 }))
  const scene = model(translate(2, 0, 0, post), translate(-2, 0, 0, post))
  const plan = compileModel(scene)
  assert.equal(plan.shapes.length, 2)
  assert.deepEqual(
    plan.instances.map((i) => i.shape),
    [0, 1, 0, 1],
  )
  assert.deepEqual(plan.instances[1].matrix.slice(9), [2, 1, 0])
  assert.deepEqual(plan.instances[1].source, [
    'parts',
    0,
    'parts',
    0,
    'parts',
    1,
    'parts',
    0,
    'parts',
    0,
  ])
  assert.deepEqual(plan, compileModel(JSON.parse(JSON.stringify(scene))))
  assert.ok(Object.isFrozen(plan.ir.parts[0]))
  assert.ok(!Object.isFrozen(scene.parts[0]))
  assert.equal(standardSchemas.validator('model'), modelSchema)
  assert.equal(standardSchemas.match('model3d', '')?.id, 'model')
  const failure = err(issue('asset.missing'))
  assert.deepEqual(modelResult(post, failure), failure)
})
test('the language service locates invalid dimensions in serialized models', () => {
  const service = languageTools()
  const doc = { name: 'lamp.model.json', format: 'json' as const }
  const text = JSON.stringify(model(sphere({ radius: 1 })))
  assert.deepEqual(service.diagnostics({ ...doc, text }), [])
  const invalid = text.replace('"radius":1', '"radius":-1')
  const issues = service.diagnostics({ ...doc, text: invalid })
  assert.equal(issues.length, 1)
  assert.deepEqual(issues[0].path, ['parts', 0, 'radius'])
  assert.equal(issues[0].match, 'exact')
})
test('nested matrices act in local space and retain shear from nonuniform parent scale', () => {
  const plan = compileModel(model(translate(3, 4, 5, scale(2, 3, 1, rotate(0, 0, Math.PI / 4, box())))))
  const geometry = bakeModel(plan, () => triangle)
  const [x, y, z] = geometry.position.slice(3, 6)
  near(x, 3 + Math.SQRT2)
  near(y, 4 + 3 * Math.SQRT1_2)
  near(z, 5)
  const [u, v, w] = geometry.normal
  near(Math.hypot(u, v, w), 1)
  for (const offset of [3, 6]) {
    const [px, py, pz] = geometry.position.slice(offset, offset + 3)
    near((px - 3) * u + (py - 4) * v + (pz - 5) * w, 0)
  }
})
test('reflections reverse corner order and UV together and preserve the outward normal', () => {
  let calls = 0
  const plan = compileModel(model(paint('#ff8000', mirrorX(translate(2, 0, 0, plane())))))
  const mesh = bakeModel(plan, () => {
    calls++
    return triangle
  })
  assert.equal(calls, 1)
  assert.deepEqual([...mesh.position.slice(0, 9)], [-2, 0, 0, -2, 1, 1, -3, 0, 0])
  assert.deepEqual([...mesh.uv.slice(0, 6)], [0, 0, 0, 1, 1, 0])
  assert.deepEqual(
    mesh.ranges.map((r) => [r.first, r.count]),
    [
      [0, 3],
      [3, 3],
    ],
  )
  near(mesh.normal[1], -Math.SQRT1_2)
  near(mesh.normal[2], Math.SQRT1_2)
  near(mesh.color[1], 0.2158605)
  assert.equal(compileModel(model(scale(-1, 1, 1, scale(-1, 1, 1, box())))).instances[0].reversed, false)
})
test('between maps unit Y endpoints onto a segment, including the antipodal direction', () => {
  for (const to of [
    [1, -1, 3],
    [1, 5, 3],
    [3, 6, -7],
  ] as const) {
    const from = [1, 2, 3] as const
    const { matrix: m } = compileModel(model(between(from, to, cone()))).instances[0]
    for (let i = 0; i < 3; i++) {
      near(m[9 + i] - m[3 + i] / 2, from[i])
      near(m[9 + i] + m[3 + i] / 2, to[i])
    }
  }
})
test('reject nonportable input, invalid units, invalid geometry and cycles with bounded diagnostics', () => {
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  const invalid = [
    cyclic,
    { ...model(box()), unit: 'cm' },
    { ...model(box()), angle: 'deg' },
    { ...model(box()), parts: [{ kind: 'javascript', source: 'draw' }] },
    { ...model(box()), parts: [scale(1, 0, 1, box())] },
    { ...model(box()), parts: [sphere({ detail: 33 })] },
    { ...model(box()), parts: [cylinder({ segments: 2 })] },
    model(disc({ innerRadius: 2 })),
    model(between([0, 0, 0], [0, 0, 0], box())),
    model(scale(1e300, 1e300, 1e300, box())),
  ]
  for (const input of invalid) assert.equal(compileModelResult(input).ok, false)
  const bad = compileModelResult(model(box(), translate(1, 0, 0, disc({ innerRadius: 1 }))))
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'model.radius')
  assert.deepEqual(bad.error.path, ['parts', 1, 'parts', 0, 'innerRadius'])
})
test('invalid backend output fails before publishing a partial mesh', () => {
  const plan = compileModel(model(box(), polyhedron('icosahedron')))
  for (const bad of [
    { index: [1, 2, 9] },
    { normal: [0, 0, 0] },
    { index: [0, 1] },
    { uv: [0, 1] },
    { position: [Infinity, 0, 0, 1, 0, 0, 0, 1, 0] },
    { normal: Array(9).fill(0) },
    { index: { length: 3000003 } },
  ]) {
    const result = bakeModelResult(plan, (shape) =>
      shape.kind === 'box' ? triangle : { ...triangle, ...bad },
    )
    assert.ok(!result.ok)
    assert.deepEqual(result.error.path, ['parts', 1])
  }
})
test('equal shapes with distinct placements share tessellation, not mutable output', () => {
  const plan = compileModel(model(transform({ scale: [1, 2, 3] }, box()), paint('#00ff00', box())))
  const first = bakeModel(plan, () => triangle)
  first.position.fill(8)
  const second = bakeModel(plan, () => triangle)
  assert.equal(second.position[0], 0)
  assert.deepEqual(Array.from(second.color.slice(9, 12)), [0, 1, 0])
})
