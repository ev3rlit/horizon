import assert from 'node:assert/strict'
import test from 'node:test'
import { EngineFault } from '../src/engine'
import { loadGltf, loadGltfResult, type GltfOptions } from '../src/scene/gltf'
import { validateWorldResult } from '../src/scene/validate'

const positions = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0)
const normals = Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1)
const uvs = Uint16Array.of(0, 65535, 65535, 65535, 0, 0)
const indices = Uint16Array.of(0, 1, 2)
const image = Uint8Array.of(0x89, 0x50, 1, 2)
const parts = [positions, normals, uvs, indices, image]
const body = Buffer.concat(
  parts.map((part) => {
    const bytes = Buffer.from(part.buffer, part.byteOffset, part.byteLength)
    return Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)])
  }),
)
let offset = 0
const bufferViews = parts.map((part) => {
  const view = { buffer: 0, byteOffset: offset, byteLength: part.byteLength }
  offset += Math.ceil(part.byteLength / 4) * 4
  return view
})
const document = {
  asset: { version: '2.0' },
  extensionsUsed: ['KHR_materials_emissive_strength', 'KHR_lights_punctual'],
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [
    { children: [1, 2], translation: [10, 0, 0], scale: [2, 2, 2] },
    { mesh: 0, translation: [1, 0, 0] },
    { extensions: { KHR_lights_punctual: { light: 0 } } },
  ],
  meshes: [
    { primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] },
  ],
  materials: [
    {
      alphaMode: 'MASK',
      emissiveFactor: [1, 0.5, 0],
      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 100 } },
      normalTexture: { index: 0, scale: 0.5 },
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 },
    },
  ],
  textures: [{ source: 0 }],
  images: [{ bufferView: 4, mimeType: 'image/png' }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
    { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
    { bufferView: 2, componentType: 5123, normalized: true, count: 3, type: 'VEC2' },
    { bufferView: 3, componentType: 5123, count: 3, type: 'SCALAR' },
  ],
  bufferViews,
  buffers: [{ byteLength: body.length }] as { byteLength: number; uri?: string }[],
  extensions: {
    KHR_lights_punctual: { lights: [{ type: 'point', intensity: 4, color: [1, 1, 1] }] },
  },
}
type Json = typeof document
const change = (edit: (copy: any) => void): Json => {
  const copy = structuredClone(document)
  edit(copy)
  return copy
}
function glb(json: object) {
  let text = Buffer.from(JSON.stringify(json))
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')])
  const chunk = (type: number, data: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt32LE(data.length, 0)
    head.writeUInt32LE(type, 4)
    return Buffer.concat([head, data])
  }
  const chunks = Buffer.concat([chunk(0x4e4f534a, text), chunk(0x004e4942, body)])
  const head = Buffer.alloc(12)
  head.writeUInt32LE(0x46546c67, 0)
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(12 + chunks.length, 8)
  return new Uint8Array(Buffer.concat([head, chunks]))
}
const options: GltfOptions = {
  prefix: 'm',
  decode: async (data) => {
    assert.deepEqual([...data], [...image])
    return { width: 1, height: 1, pixels: Uint8Array.of(1, 2, 3, 4) }
  },
}

test('a binary file becomes a valid world', async () => {
  const { notes, ...world } = await loadGltf(glb(document), options)
  assert.deepEqual(notes, [])
  assert.ok(validateWorldResult({ id: 'w', revision: 1, environment: {}, ...world }).ok)
  const [instance] = world.instances
  assert.deepEqual(instance.position, [12, 0, 0])
  assert.deepEqual(instance.scale, [2, 2, 2])
  const [mesh] = world.meshes
  assert.deepEqual([...mesh.positions], [...positions])
  assert.deepEqual([...mesh.uvs!], [0, 1, 1, 1, 0, 0])
  // The image grows to the right and up along the triangle.
  assert.deepEqual([...mesh.tangents!.slice(0, 4)], [1, 0, 0, 1])
  const [surface] = world.surfaces
  assert.deepEqual(surface.emissive, [100, 50, 0])
  assert.equal(surface.alphaCutoff, 0.5)
  assert.equal(surface.normalScale, 0.5)
  assert.equal(surface.metallic, 0)
  assert.equal(surface.program, 'standard')
  // One image serves as colour and as data.
  assert.deepEqual(surface.textures, { baseColor: 'm/image/0/color', normal: 'm/image/0/data' })
  assert.deepEqual(world.textures.map((t) => t.encoding).sort(), ['color', 'data'])
  assert.deepEqual(world.lights[0], {
    kind: 'point',
    id: 'm/light/2',
    position: [10, 0, 0],
    color: [1, 1, 1],
    candela: 4,
    range: 20,
  })
})

test('a JSON file reads its buffer from a data URI or through the loader', async () => {
  const inline = change((copy) => {
    copy.buffers[0].uri = `data:application/octet-stream;base64,${body.toString('base64')}`
  })
  const external = change((copy) => {
    copy.buffers[0].uri = 'some%20mesh.bin'
  })
  const expected = await loadGltf(glb(document), options)
  assert.deepEqual(await loadGltf(JSON.stringify(inline), options), expected)
  const load = async (uri: string) => {
    assert.equal(uri, 'some mesh.bin')
    return new Uint8Array(body)
  }
  assert.deepEqual(await loadGltf(JSON.stringify(external), { ...options, load }), expected)
  const failed = await loadGltfResult(JSON.stringify(external), options)
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'render.gltfExternal')
})

test('a sheared node keeps its shape by baking the mesh', async () => {
  const sheared = change((copy) => {
    copy.nodes[0].scale = [3, 1, 1]
    copy.nodes[1].rotation = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)]
  })
  const { meshes, instances } = await loadGltf(glb(sheared), options)
  assert.equal(instances[0].scale, undefined)
  const [, , , x, y] = meshes[0].positions
  assert.ok(Math.abs(x - 3 * Math.SQRT1_2) < 1e-6 && Math.abs(y - Math.SQRT1_2) < 1e-6)
  assert.deepEqual([...meshes[0].normals.slice(0, 3)], [0, 0, 1])
})

test('missing normals become flat ones', async () => {
  const flat = change((copy) => {
    delete copy.meshes[0].primitives[0].attributes.NORMAL
  })
  const { meshes } = await loadGltf(glb(flat), options)
  assert.deepEqual([...meshes[0].normals], [...normals])
})

test('strips and fans become triangle lists', async () => {
  const indicesOf = async (mode: number) => {
    const { meshes } = await loadGltf(
      glb(
        change((copy) => {
          copy.meshes[0].primitives[0].mode = mode
        }),
      ),
      options,
    )
    return [...meshes[0].indices]
  }
  assert.deepEqual(await indicesOf(5), [0, 1, 2])
  assert.deepEqual(await indicesOf(6), [1, 2, 0])
})

test('what would be drawn wrongly is rejected with its place', async () => {
  const rejects = async (edit: (copy: any) => void, code: string, path: string) => {
    await assert.rejects(loadGltf(glb(change(edit)), options), (error) => {
      assert.ok(error instanceof EngineFault)
      assert.deepEqual([error.data.code, error.path.join('.')], [code, path])
      return true
    })
  }
  await rejects(
    (copy) => (copy.extensionsRequired = ['KHR_draco_mesh_compression']),
    'render.gltfExtension',
    'extensionsRequired.0',
  )
  await rejects(
    (copy) => (copy.materials[0].normalTexture.extensions = { KHR_texture_transform: {} }),
    'render.gltfExtension',
    'materials.0.normalTexture.extensions.KHR_texture_transform',
  )
  await rejects(
    (copy) => (copy.materials[0].normalTexture.texCoord = 1),
    'render.gltfTexCoord',
    'materials.0.normalTexture.texCoord',
  )
  await rejects((copy) => (copy.asset.version = '1.0'), 'render.gltfVersion', 'asset.version')
  await rejects((copy) => (copy.accessors[0].count = 400), 'render.gltfRange', 'accessors.0')
  await rejects((copy) => (copy.nodes[1].children = [0]), 'render.gltfCycle', 'nodes.1')
})

test('dropped content is reported', async () => {
  const { notes } = await loadGltf(
    glb(
      change((copy) => {
        copy.animations = [{}]
        copy.extensionsUsed.push('KHR_materials_clearcoat')
      }),
    ),
    options,
  )
  assert.equal(notes.length, 2)
})
