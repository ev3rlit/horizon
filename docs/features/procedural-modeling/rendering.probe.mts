// Run from the repository root with node --import tsx. This tests data and commands, not pixels.
import assert from 'node:assert/strict'
import {
  bakeModel,
  box,
  compileModel,
  model,
  rotate,
  scale,
  translate,
  type Affine,
} from '../../../packages/engine/src/modeling/index'
import { tessellateShape } from '../../../packages/scene/src/modeling'
import { createRecordingDevice } from '../../../packages/rendering/src/backend'
import { declareField, evaluateField, fields } from '../../../packages/rendering/src/features'
import { color, defineMaterial, field, surface } from '../../../packages/rendering/src/features/material'
import {
  createRenderer,
  sceneHost,
  validateWorldResult,
  type Mesh,
  type RenderWorld,
} from '../../../packages/rendering/src/host'
import { decompose } from '../../../packages/rendering/src/scene/math'
import { drawn, eye } from '../../../packages/rendering/tests/gpu/geometry.world'

const panel = box([10, 4, 6])
const plan = compileModel(model(translate(-6, 0, 0, panel), translate(6, 0, 0, panel)))
assert.equal(plan.shapes.length, 1)
const baked = bakeModel(plan, tessellateShape)
const vertices = baked.position.length / 3
const flat: Mesh = {
  id: 'panels',
  positions: baked.position,
  normals: baked.normal,
  uvs: baked.uv,
  indices: Uint32Array.from({ length: vertices }, (_, i) => i),
  colors: Float32Array.from({ length: vertices * 4 }, (_, i) =>
    i % 4 === 3 ? 1 : baked.color[Math.floor(i / 4) * 3 + (i % 4)],
  ),
}
const world: RenderWorld = {
  id: 'flat',
  revision: 1,
  meshes: [flat],
  textures: [],
  lights: [],
  environment: {},
  surfaces: [{ id: 'paint', program: 'armor' }],
  instances: [{ id: 'pair', mesh: flat.id, surface: 'paint', position: [0, 0, 0] }],
}
const rgb = validateWorldResult({ ...world, meshes: [{ ...flat, colors: baked.color }] })
assert.ok(!rgb.ok)
assert.equal(rgb.error.code, 'render.meshSize')
assert.deepEqual(rgb.error.path, ['meshes', 0, 'colors'])

// This direct route is confined to a white, indexed box with known UVs.
const local = tessellateShape(plan.shapes[0])
const shared: Mesh = {
  id: 'panel',
  positions: Float32Array.from(local.position),
  normals: Float32Array.from(local.normal),
  uvs: Float32Array.from(local.uv!),
  indices: Uint32Array.from(local.index!),
}
const split = (m: Affine) =>
  decompose([...m.slice(0, 3), 0, ...m.slice(3, 6), 0, ...m.slice(6, 9), 0, ...m.slice(9), 1])
const repeated: RenderWorld = {
  ...world,
  id: 'shared',
  meshes: [shared],
  instances: plan.instances.map(({ matrix }, i) => {
    const pose = split(matrix)
    assert.ok(pose)
    return { id: 'panel' + i, mesh: shared.id, surface: 'paint', ...pose }
  }),
}
assert.deepEqual(
  [vertices, baked.ranges.length, shared.positions.length / 3, shared.indices.length],
  [72, 2, 24, 36],
)
for (const [i, instance] of repeated.instances.entries()) {
  const { first, count, source } = baked.ranges[i]
  assert.deepEqual(source, plan.instances[i].source)
  assert.equal(count, shared.indices.length)
  shared.indices.forEach((index, offset) => {
    for (let axis = 0; axis < 3; axis++) {
      const corner = (first + offset) * 3 + axis
      assert.equal(shared.positions[index * 3 + axis] + instance.position[axis], baked.position[corner])
      assert.equal(shared.normals[index * 3 + axis], baked.normal[corner])
    }
    for (let axis = 0; axis < 2; axis++)
      assert.equal(shared.uvs![index * 2 + axis], baked.uv[(first + offset) * 2 + axis])
  })
}
const skew = compileModel(model(scale(2, 1, 1, rotate(0, 0, Math.PI / 4, panel))))
assert.equal(split(skew.instances[0].matrix), null)

const wear = fields.clamp(fields.multiply(fields.altitude(), 0.25), 0, 1)
const sample = evaluateField(wear)
assert.deepEqual(
  [-2, 2].map((y) => sample(0, y, 0)),
  [0, 0.5],
)
const document = drawn(
  { occlusion: false },
  declareField('panel.wear', wear, { slot: true, unit: 'normalized', range: [0, 1] }),
  defineMaterial('armor', surface.of({ color: color.vertex(), roughness: field.slot('panel.wear') })),
)
for (const input of [world, repeated]) {
  assert.ok(validateWorldResult(input).ok)
  for (const compute of [false, true]) {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules: [sceneHost()] })
    try {
      const view = await renderer.view({
        id: input.id,
        world: input,
        document,
        size: [128, 128],
        camera: eye([0, 0, 32], [0, 0, 0]),
      })
      view.render({ time: 0, delta: 1 / 60 })
      const draws = device.commands.flatMap((command) =>
        command.kind === 'raster' ? command.batches.map((batch) => batch.pipeline) : [],
      )
      assert.ok(draws.some((name) => name.startsWith('geometry.draw/armor#')))
      assert.ok(device.commands.some((command) => command.kind === 'submit'))
      console.log(input.id, device.language, 'geometry.draw/armor + submit')
    } finally {
      renderer.dispose()
    }
  }
}
