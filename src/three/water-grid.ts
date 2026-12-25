import * as T from 'three/webgpu'
import type { Geometry } from '../../packages/engine/src/compile'

// A half-submerged triangle must keep its *original* three corners. Then
// barycentric bed height agrees with the terrain along the entire shore.
export function waterGrid(data: Geometry['terrain'], level: number) {
  const { positions: p, indices } = data.surround ?? data
  const count = p.length / 3
  const lookup = new Int32Array(count).fill(-1)
  const water: number[] = [],
    bed: number[] = [],
    faces: number[] = []
  for (let i = 0; i < indices.length; i += 3) {
    if (
      p[3 * indices[i] + 1] >= level &&
      p[3 * indices[i + 1] + 1] >= level &&
      p[3 * indices[i + 2] + 1] >= level
    )
      continue
    for (let k = i; k < i + 3; k++) {
      const index = indices[k]
      if (lookup[index] === -1) {
        lookup[index] = bed.length
        bed.push(p[3 * index + 1])
        // Match PlaneGeometry. The reflector expects the local normal +Z.
        water.push(p[3 * index], -p[3 * index + 2], 0)
      }
      faces.push(lookup[index])
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setIndex(faces)
  geometry.setAttribute('position', new T.Float32BufferAttribute(water, 3))
  geometry.setAttribute('bedHeight', new T.Float32BufferAttribute(bed, 1))
  return geometry
}
