// A draw can retain its previous complete cut while the next pages arrive.
// Pages share the immutable authoring vertex table, including UV seams.
import { decodePage, type Page } from '../../../src/three/virtual/archive'

export type V3 = readonly [number, number, number]
export type Cut = { triangles: number; error: number; pages: Page[] }
export type Part = {
  asset: string
  nodes: number[]
  vertices: string
  indices: string
  size: V3
  start: number
  count: number
  cuts: Cut[]
}
export type Archive = {
  version: 1
  vertexBytes: number
  materialCount: number
  parts: Record<string, Part>
}
export const stride = 14

export function readCut(bytes: Uint8Array, part: Part, level: number) {
  const cut = part.cuts[level]
  const indices = new Uint16Array(3 * cut.triangles)
  let at = 0
  for (const page of cut.pages) {
    const clusters = decodePage(page, bytes.subarray(page.offset, page.offset + page.size), part.count)
    for (const cluster of clusters) {
      indices.set(cluster.indices, at)
      at += cluster.indices.length
    }
  }
  if (at !== indices.length) throw Error('Incomplete refinement')
  return indices
}

// Camera-space depth of the near side of an oriented bound. Conservative
// for oblique, non-uniformly scaled instances, including the optical near plane.
export function cutFor(
  part: Part,
  scale: number,
  focalPixels: number,
  nearDepth: number,
  tolerance: number,
  previous?: number,
) {
  if (!(scale > 0 && focalPixels > 0 && tolerance >= 0)) throw Error('Invalid projection')
  if (nearDepth <= 0 || tolerance === 0) return 0
  const gain = (scale * focalPixels) / nearDepth
  let level = 0
  for (let i = 1; i < part.cuts.length; i++) {
    // Coarsen a little later than refinement to avoid toggling on a boundary.
    const threshold = previous !== undefined && previous < i ? tolerance * 0.78 : tolerance
    if (part.cuts[i].error * gain > threshold) break
    level = i
  }
  return level
}

export function vertex(bytes: DataView, part: Part, i: number) {
  if (i < 0 || i >= part.count) throw Error('Vertex outside assembly')
  const offset = (part.start + i) * stride
  const p = (axis: number) => (bytes.getUint16(offset + axis * 2, true) / 65535 - 0.5) * part.size[axis]
  return {
    position: [p(0), p(1), p(2)] as V3,
    normal: [
      bytes.getInt8(offset + 10) / 127,
      bytes.getInt8(offset + 11) / 127,
      bytes.getInt8(offset + 12) / 127,
    ] as V3,
    uv: [bytes.getInt16(offset + 6, true) / 8192, bytes.getInt16(offset + 8, true) / 8192],
    material: bytes.getUint8(offset + 13),
  }
}
