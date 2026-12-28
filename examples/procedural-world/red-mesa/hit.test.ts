import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  axisRotation,
  rotate,
  type Instance,
  type Mesh,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'
import { openDrive } from '@everlight/procedural-world/runtime'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { Vector3 } from 'three'
import { makeRig } from './rig'
import { hitWorld } from './hit'

function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

const triangle: Mesh = {
  id: 'panel',
  positions: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 0, 0, 0, 1, 2]),
}
const from: Vec3 = [0, 0, 0],
  forward: Vec3 = [0, 0, -2]
const near: Instance = {
  id: 'door',
  mesh: 'panel',
  surface: 'sand',
  position: [0, 0, -3],
  tags: ['yard', 'bay-2'],
  scale: [2, 2, 0.125],
}
const far: Instance = { ...near, id: 'wall', tags: undefined, position: [0, 0, -8], scale: 300 }
function world(instances: Instance[]): RenderWorld {
  return {
    id: 'test',
    revision: 1,
    meshes: [triangle],
    instances,
    surfaces: [{ id: 'sand', program: 'standard' }],
    textures: [],
    lights: [],
    environment: {},
  }
}

test('nearest triangle wins independent of draw order, local scaling and clipping range', () => {
  for (const instances of [
    [near, far],
    [far, near],
  ]) {
    const frame = world(instances)
    const found: string[] = []
    const hit = hitWorld(frame, from, forward, {
      origin: (id) => {
        found.push(id)
        return undefined
      },
    })
    assert.deepEqual(found, ['door'])
    assert.deepEqual(hit, {
      id: 'door',
      mesh: 'panel',
      position: [0, 0, -3],
      distance: 3,
      triangle: 1,
      tags: near.tags,
    })
    assert.equal(hitWorld(frame, from, forward, { near: 4 })?.id, 'wall')
    assert.equal(hitWorld(frame, from, forward, { far: 2 }), undefined)
    // The ray enters the door's bounding box but misses its triangle.
    assert.equal(hitWorld(frame, [1.8, 1.8, 0], forward)?.id, 'wall')
  }
})

test('mirrored scale, rotation, and translation are inverted in the renderer order', () => {
  const moved: Instance = {
    ...near,
    position: [21, 9, 11],
    rotation: axisRotation([0, 1, 0], Math.PI / 2),
    scale: [-2, 3, 0.2],
  }
  const frame = world([moved])
  for (const x of [26, 16]) {
    const hit = hitWorld(frame, [x, 9.3, 11.4], [21 - x, 0, 0])
    assert.ok(hit)
    assert.ok(Math.abs(hit.distance - 5) < 1e-9)
    assert.ok(Math.abs(hit.position[0] - 21) < 1e-9)
    assert.equal(hit.triangle, 1)
  }
  const later = { ...frame, revision: 2, instances: [{ ...moved, position: [21, 1, 11] as Vec3 }] }
  assert.equal(hitWorld(later, [26, 9.3, 11.4], [-1, 0, 0]), undefined)
  assert.ok(hitWorld(frame, [26, 9.3, 11.4], [-1, 0, 0]))
})

test('degenerate triangles, singular scales, hidden back rays and empty selections produce no hit', () => {
  const frame = world([
    { ...near, scale: 0 },
    { ...far, position: [0, 0, 4] },
  ])
  assert.equal(hitWorld(frame, from, forward), undefined)
  assert.equal(hitWorld(world([near]), from, from), undefined)
  assert.equal(hitWorld(world([near]), from, [NaN, 0, -1]), undefined)
  const collapsed = { ...triangle, indices: triangle.indices.subarray(0, 3) }
  assert.equal(hitWorld({ ...world([near]), meshes: [collapsed] }, from, forward), undefined)
  const repeated = Array.from({ length: 2000 }, (_, i) => ({
    ...near,
    id: 'plant_' + i,
    position: [i + 5, 0, -2] as Vec3,
  }))
  assert.equal(hitWorld(world([...repeated, far]), from, forward)?.id, 'wall')
})

test('a posed split axle triangle resolves back to its original TALUS repeat and face', () => {
  const packageText = readFileSync(
    new URL('../../procedural-modeling/pickup/talus.model.json', import.meta.url),
    'utf8',
  )
  const model = value(compileModelProject(value(readModelProjectSync({ packageText }))))
  const rig = makeRig(value(model.evaluate(model.defaults, false)).artifact, false)
  const session = value(
    openDrive(
      {
        main: { point: () => ({ x: 1.8, z: 0 }), at: () => ({ fx: 0, fz: -1 }) },
        ground: () => ({ height: 0, normal: [0, 1, 0], surface: 'asphalt', key: ['ground'] }),
      },
      { chassis: rig.chassis },
    ),
  )
  const front = rig.pose(value(session.tick(8))).find((i) => i.id === 'axle_darkFrontL/9')!
  session.dispose()
  const mesh = rig.world.meshes.find((m) => m.id === front.mesh)!
  // Independently transform the source vertices with the host and shoot into their centroid.
  function vertex(k: number) {
    const offset = 3 * mesh.indices[k]
    const p = [0, 1, 2].map(
      (axis) =>
        mesh.positions[offset + axis] *
        (typeof front.scale === 'number' ? front.scale : (front.scale?.[axis] ?? 1)),
    )
    return new Vector3(...rotate(front.rotation!, p as unknown as Vec3)).add(
      new Vector3(...front.position),
    )
  }
  const a = vertex(0),
    b = vertex(1),
    c = vertex(2)
  const center = a
    .clone()
    .add(b)
    .add(c)
    .multiplyScalar(1 / 3)
  const normal = b.sub(a).cross(c.sub(a)).normalize()
  const origin = center.clone().addScaledVector(normal, 0.00001)
  const hit = hitWorld(
    { ...rig.world, instances: [front] },
    origin.toArray(),
    normal.negate().toArray(),
    { origin: rig.origin },
  )
  assert.ok(hit?.source?.element)
  assert.equal(hit.triangle, 0)
  assert.equal(hit.source.instance, 'axle_darkFrontL')
  assert.notEqual(hit.source.triangle, hit.triangle)
  assert.deepEqual(hit.source.element.key.slice(-3), ['runninggear.json', 'form_axle', 9])
  assert.ok(center.distanceTo(new Vector3(...hit.position)) < 1e-8)
})
