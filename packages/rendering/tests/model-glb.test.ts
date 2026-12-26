import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix3, Matrix4, Vector3 } from 'three'
import { materializeModel } from '../../engine/src/modeling/artifact'
import { boxSolid } from '../../engine/src/modeling/topology'
import type { SolidPart } from '../../engine/src/modeling/solid'
import type { ArtifactInstance, Result } from '../src/engine'
import { deriveTangents, exportModelGlb, loadModelGltf, type ModelGlbOptions } from '../src/scene'

function read<T>(result: Result<T>) {
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.error))
  return result.value
}
const box = boxSolid('panel', [10, 4, 6])
const split = {
  ...box,
  faces: box.faces.map((face, i) => (i === 2 ? { ...face, material: 'brass' } : face)),
}
const first: SolidPart = {
  id: '좌현',
  matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, -6, 0, 0],
  solid: split,
  color: '#315C84',
}
const second: SolidPart = {
  ...first,
  id: 'starboard',
  matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 6, 0, 0],
  color: '#C47534',
}
const pair = read(materializeModel([first, second], 4))
const options: ModelGlbOptions = {
  document: 'plates',
  outputRevision: 12,
  time: 4.5,
  quality: 'full',
  allowLoss: ['calls', 'history', 'selection', 'polygons', 'corners'],
  paint: (item) => ({
    program: 'standard',
    metallic: item.material === 'brass' ? 0.95 : 0.3,
    roughness: 0.42,
  }),
}

test('GLB 2.0 shares accessors across material variants and maps each region to the actual file primitive', async () => {
  const { bytes, report } = read(exportModelGlb(pair, options))
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert.equal(data.getUint32(0, true), 0x46546c67)
  assert.equal(data.getUint32(4, true), 2)
  assert.equal(data.getUint32(8, true), bytes.length)
  const length = data.getUint32(12, true)
  assert.equal(length % 4, 0)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)))
  assert.equal(header.nodes.length, 2)
  assert.equal(header.nodes[0].name, first.id)
  assert.equal(header.meshes.length, 2)
  assert.equal(header.accessors.length, 10)
  assert.equal(header.materials.length, 4)
  assert.equal(report.sourceRevision, 4)
  assert.equal(report.outputRevision, 12)
  assert.equal(report.mapping.length, 4)
  for (const i of [0, 1]) {
    const [a, b] = header.meshes.map((m: { primitives: unknown[] }) => m.primitives[i])
    assert.deepEqual(a.attributes, b.attributes)
    assert.equal(a.indices, b.indices)
    assert.notEqual(a.material, b.material)
    assert.equal(header.accessors[a.attributes.POSITION].min.length, 3)
  }
  const { artifact, world } = read(await loadModelGltf(bytes, { revision: 12 }))
  assert.equal(artifact.instances.length, 4)
  for (const row of report.mapping) {
    const got = artifact.instances.find((i) => i.part === 'gltf/node/' + row.node + '/' + row.primitive)!
    const expected = pair.instances.find(
      (i) => i.part === row.placement[0] && i.material === row.region,
    )!
    assert.equal(got.material, 'gltf/material/' + row.material)
    assert.deepEqual(got.tint, expected.tint)
    const paint = world.surfaces.find((s) => s.id === got.material)!
    assert.equal(paint.roughness, 0.42)
    assert.equal(paint.metallic, expected.material === 'brass' ? 0.95 : 0.3)
    assert.notDeepEqual(got.mesh.faces[0], expected.mesh.faces[0])
    assert.equal(got.mesh.faces[0][1], '12')
  }
})

function triangles(item: ArtifactInstance) {
  const { matrix: m, mesh } = item
  const transform = new Matrix4().fromArray([
    ...m.slice(0, 3),
    0,
    ...m.slice(3, 6),
    0,
    ...m.slice(6, 9),
    0,
    ...m.slice(9),
    1,
  ])
  const inverseTranspose = new Matrix3().getNormalMatrix(transform)
  const sign = Math.sign(transform.determinant())
  const tangents = mesh.tangents ?? deriveTangents(mesh)
  return Array.from(mesh.indices, (_, k) => {
    const v = mesh.indices[sign < 0 ? k - (k % 3) + [0, 2, 1][k % 3] : k]
    return {
      point: new Vector3().fromArray(mesh.positions, v * 3).applyMatrix4(transform),
      normal: new Vector3().fromArray(mesh.normals, v * 3).applyNormalMatrix(inverseTranspose),
      tangent: new Vector3().fromArray(tangents, v * 4).transformDirection(transform),
      w: tangents[v * 4 + 3] * sign,
      uv: mesh.uvs!.slice(v * 2, v * 2 + 2),
    }
  })
}

test('GLB round trip applies reflection, scale, shear, winding and tangent handedness exactly once', async () => {
  const artifact = read(
    materializeModel(
      [
        { ...first, matrix: [0, -2, 0, -1, 0, 0, 0, 0, 3, -6, 0, 0] },
        { ...second, matrix: [-2, 0, 0, 1, 1, 0, 0, 0, 3, 6, 0, 0] },
      ],
      4,
    ),
  )
  const { bytes } = read(exportModelGlb(artifact, options))
  const loaded = read(await loadModelGltf(bytes, { revision: 12 }))
  artifact.instances.forEach((source, i) => {
    const before = triangles(source),
      after = triangles(loaded.artifact.instances[i])
    assert.equal(before.length, after.length)
    after.forEach((p, j) => {
      for (const key of ['point', 'normal', 'tangent'] as const)
        assert.ok(p[key].distanceTo(before[j][key]) < 1e-5)
      assert.deepEqual(p.uv, before[j].uv)
      assert.equal(p.w, before[j].w)
      if (j % 3 === 0) {
        const ab = after[j + 1].point.clone().sub(p.point),
          ac = after[j + 2].point.clone().sub(p.point)
        assert.ok(ab.cross(ac).normalize().dot(p.normal) > 0.99999)
      }
    })
  })
})

test('static export rejects unapproved losses including rig, roles, texture programs and invalid placement aliases', () => {
  const sourceFeatures = [{ item: 'rig' as const, path: ['child', 'weights'] }]
  const required = exportModelGlb(pair, { ...options, sourceFeatures })
  assert.ok(!required.ok)
  assert.equal(required.error.code, 'render.glbRequired')
  assert.deepEqual(required.error.path, ['plates', 'child', 'weights', 'rig'])
  assert.equal(exportModelGlb(pair, { ...options, placement: () => ['same'] }).ok, false)
  assert.equal(exportModelGlb(pair, { ...options, allowLoss: [] }).ok, false)
  assert.equal(exportModelGlb(pair, { ...options, paint: () => ({ program: 'custom' }) }).ok, false)
  assert.equal(
    exportModelGlb(pair, {
      ...options,
      paint: () => ({ program: 'standard', baseColor: [1, 1, 1, 0.5] }),
    }).ok,
    false,
  )
  const features = ['rig', 'wear', 'attributes', 'attachment', 'collision', 'role', 'program'] as const
  const { report } = read(
    exportModelGlb(pair, {
      ...options,
      sourceFeatures: features.map((item) => ({ item, path: ['child'] })),
      allowLoss: [...options.allowLoss, ...features],
    }),
  )
  assert.deepEqual(
    report.losses.slice(-features.length).map((loss) => loss.item),
    features,
  )
  assert.ok(report.losses.every((loss) => loss.path[0] === 'plates' && loss.reason && loss.replacement))
})
