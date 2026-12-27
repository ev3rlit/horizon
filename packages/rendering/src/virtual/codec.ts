import { fault } from '../ir/fault'
import type { Mesh } from '../scene/types'
import { validateWorld } from '../scene/validate'
import type { GeometryPage } from './types'

// EVG1 is little-endian. The four header words precede tightly packed attribute
// arrays and local indices. No source vertex dictionary is needed at runtime.
const magic = 0x31475645
const little = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1

function swapWords(data: Uint8Array) {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i],
      b = data[i + 1]
    data[i] = data[i + 3]
    data[i + 1] = data[i + 2]
    data[i + 2] = b
    data[i + 3] = a
  }
}

export function pageHash(data: Uint8Array) {
  let hash = 2166136261
  for (const byte of data) hash = Math.imul(hash ^ byte, 16777619)
  return hash >>> 0
}

// Reuse the same range, finiteness and attribute checks as a regular scene mesh.
export function checkGeometryMesh(mesh: Mesh) {
  validateWorld({
    id: 'geometry',
    revision: 0,
    meshes: [mesh],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  })
}

export function encodeGeometryPage(mesh: Mesh) {
  const { positions, normals, uvs, tangents, colors, indices } = mesh
  const attributes = [positions, normals, uvs, tangents, colors]
  const count = attributes.reduce((n, attr) => n + (attr?.length ?? 0), 0)
  const words = new Uint32Array(4 + count + indices.length)
  const flags = (uvs ? 1 : 0) | (tangents ? 2 : 0) | (colors ? 4 : 0)
  words.set([magic, positions.length / 3, indices.length / 3, flags])
  const floats = new Float32Array(words.buffer)
  let at = 4
  for (const attr of attributes)
    if (attr) {
      floats.set(attr, at)
      at += attr.length
    }
  words.set(indices, at)
  const data = new Uint8Array(words.buffer)
  if (!little) swapWords(data)
  return data
}

/** Decode a self-contained geometry page after checking its manifest entry and mesh data.
 * A dedicated, aligned input buffer becomes part of the immutable mesh. */
export function decodeGeometryPage(page: GeometryPage, data: Uint8Array): Mesh {
  const invalid = () => fault('geometryPage', ['pages', page.id], 'Invalid geometry page.')
  if (
    data.byteLength < 16 ||
    data.byteLength % 4 ||
    data.byteLength !== page.bytes ||
    pageHash(data) !== page.hash
  )
    throw invalid()
  // A subrange of a larger archive must not pin the entire archive in the cache.
  const buffer =
    little && data.buffer.byteLength === data.byteLength ? data.buffer : new Uint8Array(data).buffer
  if (!little) swapWords(new Uint8Array(buffer))
  const [version, vertices, triangles, flags] = new Uint32Array(buffer, 0, 4)
  const width = 6 + (flags & 1 ? 2 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 4 : 0)
  if (
    version !== magic ||
    !vertices ||
    !triangles ||
    flags > 7 ||
    triangles !== page.triangles ||
    4 + vertices * width + triangles * 3 !== data.byteLength / 4
  )
    throw invalid()
  let offset = 16
  const read = (stride: number) => {
    const values = new Float32Array(buffer, offset, vertices * stride)
    offset += values.byteLength
    return values
  }
  const mesh: Mesh = {
    id: page.id,
    positions: read(3),
    normals: read(3),
    ...(flags & 1 ? { uvs: read(2) } : {}),
    ...(flags & 2 ? { tangents: read(4) } : {}),
    ...(flags & 4 ? { colors: read(4) } : {}),
    indices: new Uint32Array(buffer, offset),
  }
  checkGeometryMesh(mesh)
  return mesh
}
