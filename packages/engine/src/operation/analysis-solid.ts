import { reject, type Geometry } from '../geometry/index.js'
import type { XYZ } from '../modeling/schema.js'
import type { CornerUV, Solid } from '../modeling/solid.js'

const uv: readonly CornerUV[] = [
  [0, 0],
  [1, 0],
  [0, 1],
]

/** Present indexed triangles as oriented solid faces, retaining point keys and per-corner UVs. */
export function triangles(g: Geometry): Solid {
  if (!g.faceKeys.length) reject('geometry.empty')
  if (g.corners.length !== g.faceKeys.length * 3 || g.winding.length !== g.faceKeys.length)
    reject('geometry.count')
  return {
    vertices: g.positions as readonly XYZ[],
    vertexKeys: g.pointKeys.map((key) => [key]),
    faces: g.faceKeys.map((face, i) => {
      const w = g.winding[i]
      if (w !== 1 && w !== -1) reject('geometry.winding', i)
      const n = i * 3
      const order = w > 0 ? [0, 1, 2] : [0, 2, 1]
      return {
        key: [face],
        vertices: order.map((j) => g.corners[n + j]),
        uv: order.map((j) => (g.uv ? (g.uv[n + j] as CornerUV) : uv[j])),
      }
    }),
  }
}
