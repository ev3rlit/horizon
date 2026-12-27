import {
  materializeModel,
  openModelSource,
  type ModelArtifact,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault, type Result } from '../../packages/engine/src/result.js'
import { loadModelGltf } from '../../packages/rendering/src/host'
import { armorSource } from './armor.js'

function value<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

// GLB 2.0 header followed by a space-padded JSON chunk and 32-bit attribute data.
function glbFile(header: object, bytes: Uint8Array) {
  const json = new TextEncoder().encode(JSON.stringify(header))
  const padded = Math.ceil(json.length / 4) * 4
  const file = new Uint8Array(28 + padded + bytes.length)
  const view = new DataView(file.buffer)
  const word = (at: number, n: number) => view.setUint32(at, n, true)
  word(0, 0x46546c67)
  word(4, 2)
  word(8, file.length)
  word(12, padded)
  word(16, 0x4e4f534a)
  file.set(json, 20)
  file.fill(0x20, 20 + json.length, 20 + padded)
  word(20 + padded, bytes.length)
  word(24 + padded, 0x004e4942)
  file.set(bytes, 28 + padded)
  return file
}

// Encode one box for both loaders. The redundant second UV set exercises loss reporting.
function files(box: ModelArtifact) {
  const { positions, normals, uvs, indices } = box.meshes[0]
  if (!uvs) throw Error('Expected plate UVs')
  const attributes = [positions, normals, uvs, indices]
  const bytes = new Uint8Array(attributes.reduce((n, v) => n + v.byteLength, 0))
  let offset = 0
  const bufferViews = attributes.map((v) => {
    const byteOffset = offset
    bytes.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), offset)
    offset += v.byteLength
    return { buffer: 0, byteOffset, byteLength: v.byteLength }
  })
  const header = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: box.instances.map(({ matrix }) => ({ mesh: 0, translation: matrix.slice(9) })),
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TEXCOORD_1: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: box.instances[0].tint } }],
    buffers: [{ byteLength: bytes.length }],
    bufferViews,
    accessors: attributes.map((v, i) => ({
      bufferView: i,
      componentType: i === 3 ? 5125 : 5126,
      type: ['VEC3', 'VEC3', 'VEC2', 'SCALAR'][i],
      count: v.length / [3, 3, 2, 1][i],
      ...(i === 0 ? { min: [-5, -2, -3], max: [5, 2, 3] } : {}),
    })),
  }
  const uri = 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...bytes))
  return {
    gltf: JSON.stringify({ ...header, buffers: [{ byteLength: bytes.length, uri }] }),
    glb: glbFile(header, bytes),
  }
}

/** Shared P0-E inputs for the CPU comparison and both graphics backends. */
export async function p0Inputs(): Promise<Record<'box' | 'gltf' | 'glb' | 'transform', ModelArtifact>> {
  const revision = 5
  const { parts } = value(openModelSource(armorSource('query'), undefined, revision))
  const box = value(materializeModel(parts, revision))
  const data = files(box)
  const gltf = value(await loadModelGltf(data.gltf, { revision })).artifact
  const glb = value(await loadModelGltf(data.glb, { revision })).artifact

  const [port, starboard] = parts
  const solid = {
    ...port.solid,
    faces: port.solid.faces.map((face) =>
      face.key.at(-1) === '+Y' ? { ...face, material: 'brass' } : face,
    ),
  }
  // Left: a quarter turn and nonuniform reflected scale. Right: a reflected shear.
  const transform = value(
    materializeModel(
      [
        { ...port, solid, matrix: [0, 0.85, 0, 1.4, 0, 0, 0, 0, 0.9, -6, 0, 0] },
        { ...starboard, solid, matrix: [-0.8, 0, 0, 0.6, 1.3, 0, 0, 0, 1, 6, 0, 0] },
      ],
      revision,
    ),
  )
  return { box, gltf, glb, transform }
}
