import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix3, Matrix4, Mesh, Vector3 } from 'three'
import { materializeModel, pickModelFace, type ModelArtifact } from '../../engine/src/modeling/artifact'
import { type SolidPart } from '../../engine/src/modeling/solid'
import { boxSolid } from '../../engine/src/modeling/topology'
import { compileScene } from '../../engine/src/scene'
import { modelScene, mountScene } from '../../scene/src/scene'
import { createRecordingDevice } from '../src/backend'
import { type Result } from '../src/engine'
import { standardMaterial } from '../src/features/material'
import { createRenderer, sceneHost } from '../src/host'
import { loadModelGltf, modelWorld, type RenderWorld } from '../src/scene'
import { compose } from '../src/scene/math'
import { drawn, eye } from './gpu/geometry.world'

const plate = boxSolid('plate', [10, 4, 6])
const placements: SolidPart[] = [-6, 6].map((x, i) => ({
  id: i ? 'starboard' : 'port',
  solid: plate,
  matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, 0, 0],
  color: '#808080',
}))
function value<T>(result: Result<T>): T {
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.error))
  return result.value
}
const pair = value(materializeModel(placements, 1))

// Compare the actual non-indexed scene triangles to indexed world triangles in draw order.
function compare(artifact: ModelArtifact, world: RenderWorld) {
  const { scene, assets, revision } = modelScene(artifact)
  const mounted = mountScene(compileScene(scene), assets)
  try {
    assert.equal(revision, world.revision)
    for (const item of world.instances) {
      const object = mounted.object(item.id)
      assert.ok(object instanceof Mesh)
      const { position, normal, uv, color } = object.geometry.attributes
      const source = world.meshes.find((m) => m.id === item.mesh)!
      const surface = world.surfaces.find((s) => s.id === item.surface)!
      const transform = new Matrix4().fromArray(
        compose(
          item.position,
          item.rotation,
          typeof item.scale === 'number' ? [item.scale, item.scale, item.scale] : item.scale,
        ),
      )
      const n = new Matrix3().getNormalMatrix(transform)
      assert.equal(source.indices.length, position.count)
      for (let j = 0; j < position.count; j += 3) {
        const vertices: Vector3[] = []
        for (const [i, k] of (transform.determinant() < 0 ? [0, 2, 1] : [0, 1, 2]).entries()) {
          const v = source.indices[j + k]
          const point = new Vector3().fromArray(source.positions, v * 3).applyMatrix4(transform)
          vertices.push(point)
          assert.ok(point.distanceTo(new Vector3().fromBufferAttribute(position, j + i)) < 1e-5)
          const direction = new Vector3().fromArray(source.normals, v * 3).applyNormalMatrix(n)
          assert.ok(direction.distanceTo(new Vector3().fromBufferAttribute(normal, j + i)) < 1e-5)
          assert.equal(source.uvs![v * 2], uv.getX(j + i))
          assert.equal(source.uvs![v * 2 + 1], uv.getY(j + i))
          assert.equal(Math.fround(surface.baseColor?.[0] ?? 1), color.getX(j + i))
        }
        const [a, b, c] = vertices
        assert.ok(
          b.sub(a).cross(c.sub(a)).normalize().dot(new Vector3().fromBufferAttribute(normal, j)) >
            0.99999,
        )
        assert.ok(pickModelFace(artifact, { revision, instance: item.id, triangle: j / 3 }).ok)
      }
    }
  } finally {
    mounted.dispose()
  }
}

test('two placements share local data and resolve the same face on different parts', () => {
  const world = modelWorld(pair)
  assert.equal(world.meshes.length, 1)
  assert.deepEqual(
    world.instances.map((i) => i.position),
    [
      [-6, 0, 0],
      [6, 0, 0],
    ],
  )
  assert.equal(pair.meshes[0].positions.length, 24 * 3)
  assert.equal(new Set(pair.meshes[0].vertices.map((k) => JSON.stringify(k))).size, 8)
  assert.equal(pair.meshes[0].indices.length, 36)
  compare(pair, world)
  const hit = { revision: 1, instance: 'draw0', triangle: 4 }
  for (const [i, part] of placements.entries()) {
    const pick = value(pickModelFace(pair, { ...hit, instance: 'draw' + i }))
    assert.deepEqual(pick.face, ['plate', 'face', '+Y'])
    assert.equal(pick.part, part.id)
  }
  for (const change of [
    { instance: 'missing' },
    { revision: 2 },
    { level: 1 },
    { triangle: -1 },
    { triangle: 12 },
  ])
    assert.equal(pickModelFace(pair, { ...hit, ...change }).ok, false)
  assert.equal(materializeModel([placements[0], placements[0]], 1).ok, false)
  assert.equal(
    materializeModel([{ ...placements[0], matrix: [0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }], 1).ok,
    false,
  )
})

test('reflection, nonuniform scale, shear and material splitting keep winding and triangle origins', () => {
  const solid = {
    ...plate,
    faces: plate.faces.map((face, i) => (i === 2 ? { ...face, material: 'brass' } : face)),
  }
  const artifact = value(
    materializeModel(
      [
        { ...placements[0], solid, matrix: [0, -2, 0, -1, 0, 0, 0, 0, 3, -6, 0, 0] },
        { ...placements[1], solid, matrix: [-2, 0, 0, 1, 1, 0, 0, 0, 3, 6, 0, 0] },
      ],
      2,
    ),
  )
  const world = modelWorld(artifact, { paint: ({ material }) => ({ program: material ?? 'standard' }) })
  assert.equal(artifact.meshes.length, 2)
  assert.equal(world.meshes.length, 4)
  assert.deepEqual(
    world.surfaces.map((s) => s.program),
    ['standard', 'brass', 'standard', 'brass'],
  )
  assert.deepEqual(value(pickModelFace(artifact, { revision: 2, instance: 'draw3', triangle: 1 })), {
    part: 'starboard',
    face: ['plate', 'face', '+Y'],
    material: 'brass',
  })
  compare(artifact, world)
})

function fixture(binary: boolean, flat = false) {
  const { positions, normals, uvs, indices } = pair.meshes[0]
  const data = [positions, normals, uvs!, indices]
  const bytes = Buffer.concat(data.map((v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)))
  let offset = 0
  const header = {
    asset: { version: '2.0' },
    nodes: [-6, 6].map((x) => ({ mesh: 0, translation: [x, 0, 0] })),
    animations: [{}],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: flat ? undefined : 1, TEXCOORD_0: 2, TEXCOORD_1: 2 },
            indices: 3,
          },
        ],
      },
    ],
    buffers: [
      {
        byteLength: bytes.length,
        uri: binary ? undefined : 'data:application/octet-stream;base64,' + bytes.toString('base64'),
      },
    ],
    bufferViews: data.map((v) => {
      const byteOffset = offset
      offset += v.byteLength
      return { buffer: 0, byteOffset, byteLength: v.byteLength }
    }),
    accessors: data.map((v, i) => ({
      bufferView: i,
      count: v.length / [3, 3, 2, 1][i],
      componentType: i === 3 ? 5125 : 5126,
      type: ['VEC3', 'VEC3', 'VEC2', 'SCALAR'][i],
    })),
  }
  const json = JSON.stringify(header)
  if (!binary) return json
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const words = (...numbers: number[]) => {
    const out = Buffer.alloc(numbers.length * 4)
    numbers.forEach((n, i) => out.writeUInt32LE(n, i * 4))
    return out
  }
  return Buffer.concat([
    words(0x46546c67, 2, 28 + text.length + bytes.length, text.length, 0x4e4f534a),
    text,
    words(bytes.length, 0x004e4942),
    bytes,
  ])
}

for (const binary of [false, true])
  test(
    (binary ? 'GLB' : 'glTF') + ' keeps both placements and reports unavailable editing data',
    async () => {
      const { world, artifact } = value(await loadModelGltf(fixture(binary), { revision: 9 }))
      assert.deepEqual(
        world.instances.map((i) => i.position),
        [
          [-6, 0, 0],
          [6, 0, 0],
        ],
      )
      for (const key of ['positions', 'normals', 'uvs', 'indices'] as const)
        assert.deepEqual(world.meshes[0][key], pair.meshes[0][key])
      const pick = value(pickModelFace(artifact, { revision: 9, instance: 'draw1', triangle: 4 }))
      assert.equal(pick.part, 'gltf/node/1/0')
      assert.deepEqual(pick.face, ['gltf/mesh/0/0', '9', 'triangle', '4'])
      assert.match(artifact.losses.join(' '), /animation/i)
      assert.match(artifact.losses.join(' '), /TEXCOORD_1/)
      compare(artifact, world)
    },
  )

test('flat shading preserves indexed vertex origins and malformed files fail explicitly', async () => {
  const { artifact } = value(await loadModelGltf(fixture(false, true), { revision: 9 }))
  assert.deepEqual(
    artifact.meshes[0].vertices.map((key) => Number(key.at(-1))),
    [...pair.meshes[0].indices],
  )
  assert.equal((await loadModelGltf('{', { revision: 0 })).ok, false)
})

for (const compute of [false, true])
  test((compute ? 'WebGPU' : 'WebGL2') + ' records geometry and submit', async () => {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules: [sceneHost()] })
    try {
      const view = await renderer.view({
        id: 'panels',
        world: modelWorld(pair),
        document: drawn({ occlusion: false }, standardMaterial()),
        size: [128, 128],
        camera: eye([0, 0, 32], [0, 0, 0]),
      })
      view.render({ time: 0, delta: 1 / 60 })
      assert.ok(
        device.commands.some(
          (c) =>
            c.kind === 'raster' &&
            c.batches.some((b) => b.pipeline.startsWith('geometry.draw/standard#')),
        ),
      )
      assert.ok(device.commands.some((c) => c.kind === 'submit'))
    } finally {
      renderer.dispose()
    }
  })
