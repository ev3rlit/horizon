import * as T from 'three/webgpu'
import type { Boulder } from '../../packages/engine/src/rocks'
import { hash } from '../../packages/engine/src/terrain'

// Packed uint16 coordinates, atlas UVs and a triangle index list. The source
// object and its four size classes are packed by examples/studio/scripts/crags.mjs.
export function readCrags(buffer: ArrayBuffer) {
  const bytes = new DataView(buffer)
  let offset = 0
  const next = () => {
    const n = bytes.getUint16(offset, true)
    offset += 2
    return n
  }
  const variants = next(),
    tiers = next()
  if (!variants || tiers !== 4) throw Error('암석 자료의 단계 수를 확인하세요.')
  const shapes = Array.from({ length: variants * tiers }, () => {
    const vertices = next(),
      corners = next()
    if (vertices < 3 || !corners || corners % 3) throw Error('암석 자료의 면 수를 확인하세요.')
    // The scan atlas splits corners at UV seams. Accumulate area-weighted
    // normals on the original positions, then restore the split UV indices.
    // Three packed uint16 coordinates fit exactly in a JS number.
    const points = new Float32Array(vertices * 3)
    const first = new Map<number, number>()
    const shared = Uint16Array.from({ length: vertices }, (_, i) => {
      let key = 0
      for (let axis = 0; axis < 3; axis++) {
        const value = next()
        key = key * 65536 + value
        points[3 * i + axis] = value / 65535 - 0.5
      }
      if (!first.has(key)) first.set(key, i)
      return first.get(key)!
    })
    const uv = Float32Array.from({ length: vertices * 2 }, () => next() / 65535)
    const faces = Uint16Array.from({ length: corners }, () => {
      const i = next()
      if (i >= vertices) throw Error('암석 자료의 정점 번호를 확인하세요.')
      return i
    })
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(points, 3))
    g.setAttribute('uv', new T.BufferAttribute(uv, 2))
    g.setIndex(
      new T.BufferAttribute(
        faces.map((i) => shared[i]),
        1,
      ),
    )
    g.computeVertexNormals()
    const normals = g.getAttribute('normal') as T.BufferAttribute
    shared.forEach((source, i) => {
      if (i !== source) normals.copyAt(i, normals, source)
    })
    g.setIndex(new T.BufferAttribute(faces, 1))
    g.computeBoundingSphere()
    return g
  })
  if (offset !== buffer.byteLength) throw Error('암석 자료의 길이를 확인하세요.')
  return {
    shapes,
    variants,
    isShingle: (index: number) => index < variants,
    index(stone: Boulder) {
      const [x, , z] = stone.center
      const size = stone.scale[0]
      const tier = size < 0.41 ? 0 : size < 1.62 ? 1 : size < 5.6 ? 2 : 3
      return (
        variants * tier + Math.floor(hash(Math.round(x * 100), Math.round(z * 100), 23939) * variants)
      )
    },
  }
}
