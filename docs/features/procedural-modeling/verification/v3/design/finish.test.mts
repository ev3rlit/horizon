// CPU-only hand-authored optical witnesses for 03/05. The GLB reader is independent.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Mesh, MeshPhysicalMaterial } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { boxSolid, materializeModel } from '../../../../../../packages/engine/src/modeling/index.ts'
import { exportModelGlb, loadModelGltf } from '../../../../../../packages/rendering/src/scene/index.ts'
import { unwrap } from '../../../../../../examples/procedural-modeling/gallery/project.ts'

// A scalar linear-light channel. Depth is reversed. Inputs are not draw-order sorted.
type Pane = { z: number; reflection: number; transmittance: number }
function compose(panes: Pane[], behind: number, depth: number) {
  const front = panes.filter((p) => p.z > depth).sort((a, b) => b.z - a.z)
  if (front.length > 4) throw Error('layer limit')
  if (front.some((p, i) => i > 0 && p.z === front[i - 1].z)) throw Error('ambiguous layer')
  return front.reduceRight((value, p) => p.reflection + p.transmittance * value, behind)
}
test('Occlusion, overlapping panes and a depth-order swap change the linear reference channel', () => {
  const a = { z: 0.8, reflection: 0.1, transmittance: 0.8 },
    b = { z: 0.6, reflection: 0.3, transmittance: 0.5 }
  const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12)
  near(compose([a, b], 0.4, 0.2), 0.5)
  near(compose([b, a], 0.4, 0.2), 0.5)
  near(compose([{ ...a, z: 0.5 }, b], 0.4, 0.2), 0.51)
  near(compose([a, b], 0.4, 0.7), 0.42)
  near(compose([a, b], 0.4, 0.9), 0.4)
  assert.throws(() => compose([a, a], 0.4, 0.2), /ambiguous/)
  assert.throws(
    () =>
      compose(
        [0.3, 0.4, 0.5, 0.6, 0.7].map((z) => ({ ...a, z })),
        0.4,
        0.2,
      ),
    /limit/,
  )
})
// Keep the existing exporter intact. Change only the GLB JSON chunk for the external loader.
function sample(extension: string, fields: Record<string, number>) {
  const artifact = unwrap(
    materializeModel(
      [
        {
          id: 'sample',
          matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
          color: '#718b90',
          solid: boxSolid('sample', [1, 1, 0.005]),
        },
      ],
      0,
    ),
  )
  const file = unwrap(
    exportModelGlb(artifact, {
      document: 'sample',
      outputRevision: 0,
      time: 0,
      quality: 'full',
      allowLoss: ['calls', 'history', 'selection', 'polygons', 'corners'],
      paint: () => ({ program: 'standard', metallic: 0, roughness: 0.2 }),
    }),
  )
  const old = Buffer.from(file.bytes)
  const offset = 20 + old.readUInt32LE(12)
  const doc = JSON.parse(old.toString('utf8', 20, offset))
  assert.equal(doc.materials.length, 1)
  doc.extensionsUsed = [extension]
  doc.extensionsRequired = [extension]
  doc.materials[0].extensions = { [extension]: fields }
  const raw = Buffer.from(JSON.stringify(doc))
  const json = Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20)])
  const bytes = Buffer.concat([old.subarray(0, 20), json, old.subarray(offset)])
  bytes.writeUInt32LE(bytes.length, 8)
  bytes.writeUInt32LE(json.length, 12)
  return Uint8Array.from(bytes)
}
for (const [name, fields] of [
  ['KHR_materials_clearcoat', { clearcoatFactor: 0.8, clearcoatRoughnessFactor: 2 / 15 }],
  ['KHR_materials_transmission', { transmissionFactor: 0.92 }],
] as const) {
  test(name + ' is observable in a separate GLB reader without a report', async () => {
    const bytes = sample(name, fields)
    const result = await new GLTFLoader().parseAsync(bytes.buffer, '')
    const meshes: Mesh[] = []
    result.scene.traverse((node) => {
      if (node instanceof Mesh) meshes.push(node)
    })
    assert.equal(meshes.length, 1)
    const m = meshes[0].material
    assert.ok(m instanceof MeshPhysicalMaterial)
    if ('clearcoatFactor' in fields) {
      assert.equal(m.clearcoat, 0.8)
      assert.equal(m.clearcoatRoughness, 2 / 15)
    } else assert.equal(m.transmission, 0.92)
    assert.equal(m.opacity, 1)
  })
}
test('Unknown required extensions must never silently disappear on import', async () => {
  const r = await loadModelGltf(sample('VENDOR_test_unknown', {}), { revision: 0 })
  if (r.ok) assert.fail('expected rejection')
  assert.equal(r.error.code, 'render.gltfExtension')
  assert.deepEqual(r.error.path, ['extensionsRequired', 0])
})
