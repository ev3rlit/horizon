import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix3, Matrix4, Mesh, Quaternion, Vector3 } from 'three'
import { p0Inputs } from '../../../../examples/procedural-modeling/verify-inputs.js'
import { pickModelFace, type ModelArtifact } from '../../../../packages/engine/src/modeling/index.js'
import { compileScene } from '../../../../packages/engine/src/scene'
import { modelWorld } from '../../../../packages/rendering/src/host'
import { modelScene, mountScene } from '../../../../packages/scene/src/scene'

test('P0-E imports share the plate data and retain only versioned triangle and vertex identities', async () => {
  const { box, gltf, glb } = await p0Inputs()
  assert.deepEqual(gltf, glb)
  assert.deepEqual(box.losses, [])
  assert.equal(box.meshes.length, 1)
  for (const input of [gltf, glb]) {
    assert.equal(input.meshes.length, 1)
    const [mesh] = input.meshes
    for (const key of ['indices', 'positions', 'normals', 'uvs'] as const)
      assert.deepEqual(mesh[key], box.meshes[0][key])
    assert.equal(mesh.vertices.length, 24)
    for (const [i, key] of mesh.vertices.entries())
      assert.deepEqual(key, ['gltf/mesh/0/0', '5', 'vertex', String(i)])
    for (const [i, draw] of input.instances.entries()) {
      assert.equal(draw.mesh, mesh)
      assert.deepEqual(draw.tint, box.instances[i].tint)
      assert.deepEqual(draw.matrix, box.instances[i].matrix)
      assert.equal(draw.material, 'gltf/material/0')
    }
    const losses = input.losses.join(' ')
    assert.match(losses, /TEXCOORD_1/)
    assert.match(losses, /polygon boundaries and procedural history/)
    assert.match(losses, /material, texture and lighting/)
  }
})

// Local positions from the dimensions and the UV orientation of each side.
// Do not use triangulation or the two adapters to compute expected positions.
const sides = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as const
type Side = (typeof sides)[number]
function corner(side: Side, u: number, v: number) {
  const s = 2 * u - 1
  const t = 2 * v - 1
  switch (side) {
    case '+X':
      return new Vector3(5, 2 * t, -3 * s)
    case '-X':
      return new Vector3(-5, 2 * t, 3 * s)
    case '+Y':
      return new Vector3(5 * s, 2, -3 * t)
    case '-Y':
      return new Vector3(5 * s, -2, 3 * t)
    case '+Z':
      return new Vector3(5 * s, 2 * t, 3)
    case '-Z':
      return new Vector3(-5 * s, 2 * t, -3)
  }
}

function placed({ x, y, z }: Vector3, left: boolean, transformed: boolean) {
  if (!transformed) return new Vector3(x + (left ? -6 : 6), y, z)
  return left
    ? new Vector3(-6 + 1.4 * y, 0.85 * x, 0.9 * z)
    : new Vector3(6 - 0.8 * x + 0.6 * y, 1.3 * y, z)
}

function compare(artifact: ModelArtifact, imported: boolean, transformed: boolean) {
  const world = modelWorld(artifact)
  const { scene, assets, revision, losses } = modelScene(artifact)
  assert.equal(revision, 5)
  assert.equal(world.revision, revision)
  assert.deepEqual(losses, artifact.losses)
  assert.equal(world.instances.length, transformed ? 4 : 2)
  assert.equal(world.meshes.length, transformed ? 4 : 1)
  const mounted = mountScene(compileScene(scene), assets)
  try {
    for (const [i, draw] of world.instances.entries()) {
      const left = transformed ? i < 2 : i === 0
      const brass = transformed && i % 2 === 1
      const region = sides.filter((side) => !transformed || (side === '+Y') === brass)
      const part = imported ? 'gltf/node/' + i + '/0' : left ? 'port' : 'starboard'
      const mesh = world.meshes.find((m) => m.id === draw.mesh)!
      const object = mounted.object(draw.id)
      assert.ok(object instanceof Mesh)
      const { position, normal, uv } = object.geometry.attributes
      assert.equal(mesh.indices.length, region.length * 6)
      assert.equal(position.count, mesh.indices.length)
      const scale = draw.scale ?? 1
      const pose = new Matrix4().compose(
        new Vector3(...draw.position),
        new Quaternion(...(draw.rotation ?? [0, 0, 0, 1])),
        typeof scale === 'number' ? new Vector3().setScalar(scale) : new Vector3(...scale),
      )
      const normalMatrix = new Matrix3().getNormalMatrix(pose)
      const hit = { instance: draw.id, revision, triangle: 0 }
      const stale = pickModelFace(artifact, { ...hit, revision: revision - 1 })
      assert.ok(!stale.ok)
      assert.equal(stale.error.code, 'model.staleDisplay')
      assert.deepEqual(stale.error.path, ['revision'])
      for (let j = 0; j < position.count; j += 3) {
        const triangle = j / 3
        const side = region[Math.floor(triangle / 2)]
        const pick = pickModelFace(artifact, { ...hit, triangle })
        assert.ok(pick.ok)
        assert.equal(pick.value.part, part)
        assert.deepEqual(
          pick.value.face,
          imported ? ['gltf/mesh/0/0', '5', 'triangle', String(triangle)] : ['plate', 'face', side],
        )
        assert.equal(pick.value.material, imported ? 'gltf/material/0' : brass ? 'brass' : undefined)

        // Both transformed placements reflect. The shear is baked, the rotation is instanced.
        const diagonal =
          triangle % 2 === 0
            ? [
                [0, 0],
                [1, 0],
                [1, 1],
              ]
            : [
                [0, 0],
                [1, 1],
                [0, 1],
              ]
        const corners = transformed ? [diagonal[0], diagonal[2], diagonal[1]] : diagonal
        const points = corners.map(([u, v]) => placed(corner(side, u, v), left, transformed))
        const [a, b, c] = points
        const outward = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
        assert.ok(outward.dot(a.clone().sub(new Vector3(left ? -6 : 6, 0, 0))) > 0)
        for (const [k, expected] of points.entries()) {
          const index = mesh.indices[j + (pose.determinant() < 0 ? [0, 2, 1][k] : k)]
          const actual = new Vector3().fromArray(mesh.positions, 3 * index).applyMatrix4(pose)
          const direction = new Vector3()
            .fromArray(mesh.normals, 3 * index)
            .applyNormalMatrix(normalMatrix)
          assert.ok(actual.distanceTo(expected) < 1e-5)
          assert.ok(direction.distanceTo(outward) < 1e-5)
          assert.ok(new Vector3().fromBufferAttribute(position, j + k).distanceTo(expected) < 1e-5)
          assert.ok(new Vector3().fromBufferAttribute(normal, j + k).distanceTo(outward) < 1e-5)
          assert.deepEqual([mesh.uvs![2 * index], mesh.uvs![2 * index + 1]], corners[k])
          assert.deepEqual([uv.getX(j + k), uv.getY(j + k)], corners[k])
        }
      }
    }
  } finally {
    mounted.dispose()
  }
}

for (const name of ['box', 'gltf', 'glb', 'transform'] as const)
  test(
    'P0-E scene3d and RenderWorld match all 24 analytic triangles and picks for ' + name,
    async () => {
      const inputs = await p0Inputs()
      compare(inputs[name], name === 'gltf' || name === 'glb', name === 'transform')
    },
  )
