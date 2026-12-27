import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { DoubleSide, Mesh, MeshPhysicalMaterial } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { materializeModel } from '../../engine/src/modeling/artifact'
import { boxSolid } from '../../engine/src/modeling/topology'
import type { Result } from '../src/engine'
import { exportModelGlb, loadModelGltf, type ModelGlbOptions, type TextureData } from '../src/scene'

function read<T>(value: Result<T>) {
  assert.ok(value.ok, value.ok ? '' : JSON.stringify(value.error))
  return value.value
}
const artifact = read(
  materializeModel(
    [
      {
        id: 'panel',
        solid: boxSolid('panel', [1, 1, 0.05]),
        color: '#ff8800',
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
      },
    ],
    4,
  ),
)
const profile = 'pbr-static@2'
const options: ModelGlbOptions = {
  profile,
  document: 'study',
  quality: 'full',
  outputRevision: 7,
  time: 1,
  paint: () => ({ program: 'coat', metallic: 0.45, roughness: 0.31, emissive: [30, 25, 16] }),
  finish: () => ({ clearcoat: { factor: 0.8, roughness: 2 / 15 } }),
  allowLoss: ['calls', 'history', 'selection', 'polygons', 'corners'],
}
const encodePng = (tex: TextureData) =>
  PNG.sync.write(
    Object.assign(new PNG({ width: tex.width, height: tex.height }), { data: Buffer.from(tex.pixels) }),
  )
const decode = async (data: Uint8Array) => {
  const image = PNG.sync.read(Buffer.from(data))
  return { width: image.width, height: image.height, pixels: Uint8Array.from(image.data) }
}
const color: TextureData = {
  id: 'paint',
  encoding: 'color',
  width: 1,
  height: 2,
  pixels: new Uint8Array([239, 129, 106, 255, 32, 26, 13, 255]),
}
const data: TextureData = {
  ...color,
  id: 'detail',
  encoding: 'data',
  pixels: new Uint8Array([123, 127, 255, 255, 130, 124, 255, 255]),
}
const mapped: ModelGlbOptions = {
  ...options,
  textures: [color, data],
  encodePng,
  paint: () => ({
    program: 'coat',
    textures: {
      baseColor: color.id,
      normal: data.id,
      occlusion: data.id,
      metallicRoughness: data.id,
      emissive: color.id,
    },
    normalScale: 0.9,
    occlusion: 0.6,
  }),
  finish: () => ({ clearcoat: { factor: 0.8, roughness: 2 / 15, normal: true } }),
}

async function independentlyRead(bytes: Uint8Array) {
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
  const mesh = gltf.scene.children[0]
  assert.ok(mesh instanceof Mesh)
  const material = mesh.material
  assert.ok(material instanceof MeshPhysicalMaterial)
  return material
}
test('Static PBR keeps coating and radiance without a provenance report or a live program', async () => {
  const { bytes, report } = read(exportModelGlb(artifact, options))
  const m = await independentlyRead(bytes)
  assert.equal(m.clearcoat, 0.8)
  assert.equal(m.clearcoatRoughness, 2 / 15)
  assert.deepEqual(
    m.emissive.toArray().map((v) => v * m.emissiveIntensity),
    [30, 25, 16],
  )
  const { world } = read(await loadModelGltf(bytes, { revision: 7, profile }))
  assert.equal(world.surfaces[0].program, 'coat')
  assert.deepEqual(world.surfaces[0].extra, [0.8, 2 / 15])
  assert.deepEqual(world.surfaces[0].emissive, [30, 25, 16])
  assert.equal(report.method, profile)
  assert.equal((await loadModelGltf(bytes, { revision: 7 })).ok, false)
})
test('One optical sheet needs explicit approval for frozen thickness and retains independent coverage', async () => {
  const glass: ModelGlbOptions = {
    ...options,
    paint: () => ({
      program: 'glass',
      metallic: 0,
      baseColor: [1, 1, 1, 1],
      extra: [0.92, 0.004, 1.5, 0, 14, 5, 3, 0],
    }),
    finish: () => ({ transmission: 0.92 }),
  }
  const rejected = exportModelGlb(artifact, { ...glass, allowLoss: [...options.allowLoss, 'program'] })
  assert.ok(!rejected.ok)
  assert.equal(rejected.error.code, 'render.glbRequired')
  assert.equal(rejected.error.path?.at(-1), 'thickness')
  const { bytes, report } = read(
    exportModelGlb(artifact, { ...glass, allowLoss: [...options.allowLoss, 'thickness'] }),
  )
  const m = await independentlyRead(bytes)
  assert.equal(m.opacity, 1)
  assert.equal(m.metalness, 0)
  assert.equal(m.side, DoubleSide)
  assert.equal(m.transmission, 0.92)
  assert.deepEqual(
    m.color.toArray(),
    [14, 5, 3].map((v) => Math.exp(-v * 0.004)),
  )
  const { world } = read(await loadModelGltf(bytes, { profile, revision: 7 }))
  assert.equal(world.surfaces[0].program, 'glass')
  assert.deepEqual(world.surfaces[0].extra, [0.92, 0, 1.5, 0, 0, 0, 0, 0])
  assert.equal(report.losses.at(-1)?.item, 'thickness')
})
test('Embedded RGBA8 images are shared and aligned, preserve UV orientation and linear versus sRGB bindings', async () => {
  const { bytes } = read(exportModelGlb(artifact, mapped))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const doc = JSON.parse(new TextDecoder().decode(bytes.slice(20, 20 + view.getUint32(12, true))))
  assert.equal(doc.images.length, 2)
  assert.equal(doc.textures.length, 2)
  for (const image of doc.images) {
    const ref = doc.bufferViews[image.bufferView]
    assert.equal(image.mimeType, 'image/png')
    assert.equal(image.uri, undefined)
    assert.equal(ref.byteOffset % 4, 0)
    assert.equal(ref.target, undefined)
    assert.equal(ref.byteLength, encodePng(image.name === 'paint' ? color : data).byteLength)
  }
  assert.deepEqual(
    doc.materials[0].normalTexture,
    doc.materials[0].extensions.KHR_materials_clearcoat.clearcoatNormalTexture,
  )
  const { world } = read(
    await loadModelGltf(bytes, {
      revision: 7,
      decode,
      profile,
      program: (m) => (m.finish?.clearcoat?.normal ? 'shared-coat' : 'missing'),
    }),
  )
  const s = world.surfaces[0]
  assert.equal(s.program, 'shared-coat')
  assert.equal(s.normalScale, 0.9)
  assert.equal(s.occlusion, 0.6)
  for (const key of ['baseColor', 'emissive', 'occlusion', 'normal', 'metallicRoughness'] as const) {
    const actual = world.textures.find((t) => t.id === s.textures?.[key])
    const expected = key === 'baseColor' || key === 'emissive' ? color : data
    assert.equal(actual?.encoding, expected.encoding)
    assert.deepEqual(actual?.pixels, expected.pixels)
  }
})
test('No implicit material approximation, image fallback, partial profile or unapproved pose', () => {
  const bad: Partial<ModelGlbOptions>[] = [
    { quality: 'preview' },
    { paint: undefined },
    { finish: undefined },
    { paint: () => ({ program: 'custom' }) },
    { finish: () => ({}) },
    { finish: () => ({ transmission: 0.4 }) },
    { finish: () => ({ clearcoat: { factor: 1.1, roughness: 0.1 } }) },
    { paint: () => ({ program: 'glass', metallic: 0 }), finish: () => ({ transmission: -1 }) },
    { paint: () => ({ program: 'standard', alphaCutoff: 0 }) },
    { paint: () => ({ program: 'standard', emissive: [0, -1, 0] }) },
    { ...mapped, encodePng: undefined },
    { ...mapped, encodePng: () => new Uint8Array(3) },
    { ...mapped, textures: [color, { ...data, encoding: 'color' }] },
    { ...mapped, paint: () => ({ program: 'standard', textures: { height: data.id } }) },
  ]
  for (const opts of bad)
    assert.equal(
      exportModelGlb(artifact, { ...options, ...opts, allowLoss: [...options.allowLoss, 'program'] }).ok,
      false,
    )
  const pose = { owner: 2, tick: 7, editRevision: 2 }
  assert.equal(exportModelGlb({ ...artifact, pose }, options).ok, false)
  const glb = read(
    exportModelGlb({ ...artifact, pose }, { ...options, allowLoss: [...options.allowLoss, 'rig'] }),
  )
  assert.deepEqual(glb.report.pose, { tick: 7, editRevision: 2 })
})
test('Import refuses undeclared, missing and unsupported material fields even if buffers are valid', async () => {
  const { bytes } = read(exportModelGlb(artifact, options))
  const buf = Buffer.from(bytes)
  const offset = 20 + buf.readUInt32LE(12)
  const doc = JSON.parse(buf.toString('utf8', 20, offset))
  for (const modified of [
    { ...doc, extensionsRequired: [] },
    { ...doc, extensionsUsed: [] },
    { ...doc, extensionsRequired: [...doc.extensionsRequired, 'VENDOR_unavailable'] },
    { ...doc, materials: [{ ...doc.materials[0], extensions: {} }] },
    {
      ...doc,
      materials: [
        {
          ...doc.materials[0],
          extensions: {
            ...doc.materials[0].extensions,
            KHR_materials_clearcoat: {
              clearcoatFactor: 0.2,
              clearcoatRoughnessFactor: 0.1,
              clearcoatTexture: { index: 0 },
            },
          },
        },
      ],
    },
  ]) {
    const raw = Buffer.from(JSON.stringify(modified))
    const json = Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20)])
    const file = Buffer.concat([buf.subarray(0, 20), json, buf.subarray(offset)])
    file.writeUInt32LE(file.length, 8)
    file.writeUInt32LE(json.length, 12)
    const result = await loadModelGltf(file, { profile, revision: 7 })
    assert.ok(!result.ok)
    assert.match(result.error.code, /^render\.(glbMaterial|gltfExtension)$/)
  }
})
