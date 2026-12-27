import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  compile,
  execute,
  geometry as g,
  transform,
  vector,
  collection,
  inputs,
  math,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { modelWorld } from '../packages/rendering/src/host/index.js'
import { treeViolation } from '../packages/engine/src/declarations.js'
import { problem, value } from './support/operation.js'

const run = <T>(o: Operation<T>) => value(execute(value(compile(o)), {}))

test('literal profiles reject cycles and accessors before lowering their coordinates', () => {
  const profile: number[][] = [
    [1, 0],
    [1, 1],
  ]
  Object.defineProperty(profile[0], 0, {
    get() {
      assert.fail('a modeling declaration must never read a getter')
    },
  })
  assert.throws(
    () => g.revolve(profile),
    (e) => treeViolation(e)?.code === 'declaration.value',
  )
  const path: number[][] = []
  Object.defineProperty(path, 0, { enumerable: true, value: path })
  assert.throws(
    () => g.polyline(path),
    (e) => treeViolation(e)?.code === 'declaration.cycle',
  )
})

test('one model recipe creates four linked tires from an editable profile and a placement collection', () => {
  const schema = { radius: z.number().positive(), track: z.number(), rear: z.number() }
  const { radius, track, rear } = inputs(schema)
  const profile = [
    [0.25, -0.09],
    [radius, -0.11],
    [radius, 0.11],
    [0.25, 0.09],
  ] as const
  const tire = g.material(g.revolve(profile, 32, true), 'rubber')
  const maps = collection.map(collection.range(0, 4), (i) => {
    const side = math.subtract(math.multiply(math.remainder(i, 2), 2), 1)
    const z = math.multiply(math.floor(math.divide(i, 2)), rear)
    return transform.compose(
      transform.translate(vector.vec3(math.multiply(track, side), radius, z)),
      transform.rotateZ(-Math.PI / 2),
    )
  })
  const doc = value(compile(g.instances(tire, maps), { inputs: schema })).document
  const plan = value(compile(JSON.parse(JSON.stringify(doc)) as typeof doc, { inputs: schema }))
  for (const r of [0.4, 0.55]) {
    const parts = value(execute(plan, { inputs: { radius: r, track: 0.8, rear: 3.5 } }))
    const artifact = value(g.materialize(parts, 6))
    assert.equal(artifact.meshes.length, 1)
    assert.equal(artifact.instances.length, 4)
    assert.ok(artifact.instances.every((i) => i.material === 'rubber' && i.mesh === artifact.meshes[0]))
    const world = modelWorld(artifact)
    assert.equal(world.revision, 6)
    assert.equal(world.meshes.length, 1)
    assert.deepEqual(
      world.instances.map((i) => i.position),
      [
        [-0.8, r, 0],
        [0.8, r, 0],
        [-0.8, r, 3.5],
        [0.8, r, 3.5],
      ],
    )
    assert.ok(Math.abs(parts[0].shape.bounds.max[0] - r) < 1e-6)
  }
})
test('corner seams split display vertices, reflection swaps corners and material tags survive', () => {
  const part = g.box([2, 3, 4])
  const parts = g.merge([part, g.transform(part, transform.mirror([1, 0, 0], 2))])
  const shape = run(parts)
  assert.equal(shape.positions.length, 16)
  const artifact = value(g.materialize(shape))
  const mesh = artifact.meshes[0]
  assert.equal(mesh.vertices.length, 48)
  assert.equal(mesh.faces.length, 24)
  assert.equal(mesh.uvs?.length, 96)
  assert.equal(new Set(mesh.vertices.map((v) => v.join('/'))).size, 16)
  assert.deepEqual(shape.bounds, { min: [-1, -1.5, -2], max: [5, 1.5, 2] })
  assert.equal(modelWorld(artifact).instances.length, 1)
  const single = run(g.instance(g.material(part, 'body'), transform.translate([2, 3, 4])))
  assert.equal(value(g.materialize(single)).instances[0].material, 'body')
  assert.equal(problem(g.materialize(shape, -1)).code, 'geometry.revision')
})
test('UV sheet axes follow positive U cross V; profiles can be generated, rounded and extruded', () => {
  const s = run(
    g.sheet([
      [
        [0, 0, 0],
        [1, 0, 0],
      ],
      [
        [0, 1, 0],
        [1, 1, 0],
      ],
    ]),
  )
  assert.equal(s.normals![0][2], 1)
  const rect = g.polygon([
    [0, 0],
    [2, 0],
    [2, 1],
    [0, 1],
  ])
  const curved = run(g.extrude(g.roundOutline(rect, 0.1), 2))
  assert.equal(curved.bounds.max[2], 1)
  assert.equal(run(g.arc(1, 0, Math.PI, 8)).length, 9)
  assert.equal(run(g.circle(1, 8)).length, 8)
  assert.ok(
    run(
      g.tube(
        g.polyline([
          [0, 0, 0],
          [0, 0, 3],
        ]),
        0.5,
        8,
      ),
    ).positions.length > 0,
  )
})
test('bad profiles, nonpositive sizes and impossible resolutions fail before publication', () => {
  for (const op of [
    g.extrude(
      [
        [0, 0],
        [2, 0],
        [0, 2],
        [1, 2],
      ],
      2,
    ),
    g.extrude(
      [
        [0, 0],
        [1, 0],
        [0.5, 0.01],
      ],
      4,
      0.5,
    ),
    g.tube(
      [
        [0, 0, 0],
        [0, 1, 0],
        [0, 0, 0],
      ],
      0.2,
    ),
    g.torus(1, 2),
    g.box(-1),
    g.sphere(1, 4096),
    g.sheet([[[0, 0, 0]]]),
    g.cylinder(0),
    g.revolve([[1, 0]], 32),
    g.merge([]),
    g.merge([g.material(g.box(), 'a'), g.material(g.box(), 'b')]),
  ]) {
    assert.equal(execute(value(compile(op)), {}).ok, false)
  }
})
