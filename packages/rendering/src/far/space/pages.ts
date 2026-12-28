import { fail } from '../../ir/fault'
import { checkGeometryMesh, decodeGeometryPage, encodeGeometryPage, pageHash } from '../../virtual/codec'
import type { Brick } from './brick'
import type { DepthTile } from './tile'
import type { Vec3 } from '../../scene/types'

/** A brick owns one checked EVG1 triangle payload plus sparse lookup tables.
 * Byte offsets derive from the header. Words are little-endian on the supported web hosts. */
const magic = 0x314b5242 // BRK1
export function encodeBrick(b: Brick) {
  const geometry = encodeGeometryPage(b.mesh)
  const count = geometry.length / 4 + 8 + b.mask.length + b.offsets.length + b.faces.length
  const words = new Uint32Array(count)
  words.set([
    magic,
    b.size,
    b.offsets.length,
    b.faces.length,
    geometry.length,
    pageHash(geometry),
    b.mesh.indices.length / 3,
    0,
  ])
  let at = 8
  for (const array of [b.mask, b.offsets, b.faces]) {
    words.set(array, at)
    at += array.length
  }
  const data = new Uint8Array(words.buffer)
  data.set(geometry, at * 4)
  words[7] = pageHash(data.subarray(32))
  return data
}
export function decodeBrick(id: string, data: Uint8Array): Brick {
  const invalid = () => fail('farBrick', [id], 'Invalid BRK1 page.')
  if (data.byteLength < 32 || data.byteLength % 4) invalid()
  const w = new Uint32Array(data.slice().buffer)
  const [, size, count, refs, bytes, hash, triangles, check] = w
  if (
    w[0] !== magic ||
    (size !== 8 && size !== 16) ||
    count < 1 ||
    count > size ** 3 + 1 ||
    bytes % 4 ||
    bytes < 16 ||
    check !== pageHash(data.subarray(32))
  )
    invalid()
  const words = size ** 3 / 32
  if (8 + words + count + refs + bytes / 4 !== w.length) invalid()
  const mask = w.subarray(8, 8 + words),
    offsets = w.subarray(8 + words, 8 + words + count),
    faces = w.subarray(8 + words + count, 8 + words + count + refs)
  const prefix = new Uint32Array(words)
  let n = 0
  for (let i = 0; i < words; i++) {
    prefix[i] = n
    for (let bits = mask[i]; bits; bits &= bits - 1) n++
  }
  if (
    n + 1 !== count ||
    offsets[0] !== 0 ||
    offsets[count - 1] !== refs ||
    offsets.some((v, i) => i > 0 && v <= offsets[i - 1]) ||
    faces.some((v) => v >= triangles)
  )
    invalid()
  const mesh = decodeGeometryPage(
    { id, bytes, hash, triangles, center: [0, 0, 0], radius: 0, error: 0, children: [] },
    data.subarray(data.byteLength - bytes),
  )
  checkGeometryMesh(mesh)
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < mesh.positions.length; i++) {
    const k = i % 3
    min[k] = Math.min(min[k], mesh.positions[i])
    max[k] = Math.max(max[k], mesh.positions[i])
  }
  const step = Math.max(...max.map((n, i) => n - min[i])) / size
  if (!Number.isFinite(step) || step <= 0 || mesh.indices.length !== triangles * 3) invalid()
  return { mesh, size: size as 8 | 16, step, min, mask, prefix, offsets, faces }
}

/** A directional page has no dependency on world light or the view's exposure. */
export function encodeTile(tile: DepthTile) {
  const n = tile.texels ** 2 * tile.layers
  const w = new Uint32Array(20 + n * 9)
  const f = new Float32Array(w.buffer)
  w.set([0x31574556, tile.tile, tile.texels, tile.layers])
  f.set([...tile.toward, ...tile.right, ...tile.up, ...tile.center, tile.radius], 4)
  w.set(tile.face, 20)
  f.set(tile.depth, 20 + n)
  f.set(tile.normal, 20 + 2 * n)
  f.set(tile.color, 20 + 5 * n)
  const bytes = new Uint8Array(w.buffer)
  w[19] = pageHash(bytes.subarray(80))
  return bytes
}
export function decodeTile(data: Uint8Array): DepthTile {
  const invalid = () => fail('farTile', [], 'Invalid VEW1 page.')
  if (data.byteLength < 80 || data.byteLength % 4) invalid()
  const w = new Uint32Array(data.slice().buffer),
    f = new Float32Array(w.buffer)
  const [, tile, texels, layers] = w
  const n = texels ** 2 * layers
  if (
    w[0] !== 0x31574556 ||
    tile >= 64 ||
    texels < 1 ||
    texels > 256 ||
    layers < 1 ||
    layers > 2 ||
    w.length !== 20 + 9 * n ||
    w[19] !== pageHash(data.subarray(80))
  )
    invalid()
  const v = (k: number): Vec3 => [f[k], f[k + 1], f[k + 2]]
  const radius = f[16]
  const face = w.subarray(20, 20 + n),
    depth = f.subarray(20 + n, 20 + 2 * n),
    normal = f.subarray(20 + 2 * n, 20 + 5 * n),
    color = f.subarray(20 + 5 * n)
  if (
    !(radius > 0) ||
    !f.subarray(4, 17).every(Number.isFinite) ||
    !normal.every(Number.isFinite) ||
    !color.every(Number.isFinite) ||
    depth.some((d, i) =>
      face[i] === 0xffffffff ? d !== -Infinity : !Number.isFinite(d) || Math.abs(d) > radius * 1.000001,
    )
  )
    invalid()
  return {
    tile,
    texels,
    layers: layers as 1 | 2,
    toward: v(4),
    right: v(7),
    up: v(10),
    center: v(13),
    radius,
    face,
    depth,
    normal,
    color,
  }
}
