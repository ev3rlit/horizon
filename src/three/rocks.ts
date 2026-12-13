import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import * as T from 'three/webgpu'
import { rockLayer } from './contact'
import type { Boulder } from '../engine/rocks'

// An angular, eroded silhouette with a flatter cap. All copies share this
// non-indexed rock, so recomputing normals preserves its split facets.
export function rockGeometry() {
  const rock = new T.IcosahedronGeometry(0.5, 1)
  const p = rock.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    const scale = 1 + 0.15 * Math.sin(13 * x + 4 * z - 5 * y) * Math.cos(5 * y + 11 * z)
    p.setXYZ(i, x * scale + 0.16 * y, Math.min(y * scale, 0.31 + 0.08 * x - 0.18 * z), z * scale)
  }
  rock.computeVertexNormals()
  return rock
}

export function rockBatch(stones: Boulder[], material: T.Material, rock: T.BufferGeometry) {
  const mesh = new T.InstancedMesh(rock, material, stones.length)
  const transform = new T.Object3D()
  stones.forEach(({ center, scale, yaw, tilt }, i) => {
    transform.position.set(...center)
    transform.scale.set(...scale)
    transform.rotation.set(tilt, yaw, tilt * 0.47, 'YXZ')
    transform.updateMatrix()
    mesh.setMatrixAt(i, transform.matrix)
  })
  mesh.userData.generators = stones.map((s) => s.id.split('/')[0])
  mesh.layers.enable(rockLayer)
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

// Weld the duplicated triangle corners only after all flat fractures and
// weathering are applied. Averaging the face normals rounds their silhouette.
export function basaltGeometry(variant: number, compact = false) {
  const detail = compact
    ? variant === 0
      ? 0
      : variant < 3
        ? 1
        : 2
    : variant === 0
      ? 1
      : variant < 3
        ? 2
        : 4
  const base = new T.IcosahedronGeometry(0.5, detail)
  base.deleteAttribute('uv')
  base.deleteAttribute('normal')
  const p = base.getAttribute('position')
  const offset = variant * 13.907
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    const r =
      0.097 * Math.sin(9 * x + 7 * y + offset) * Math.sin(10 * z - 3 * y + offset) +
      0.047 * Math.sin(12 * z + 7 * x - 5 * y - offset) * Math.cos(21 * y + 6 * z - offset) +
      0.033 * Math.cos(19 * x + 27 * z + 11 * y + offset)
    const round = variant % 2 ? 0.12 : 0.26
    const norm = Math.hypot(x, y, z) / (Math.abs(x) ** 4 + Math.abs(y) ** 4 + Math.abs(z) ** 4) ** 0.25
    const s = (1 + r) * (1 + round * (norm - 1))
    const cap = 0.375 + 0.056 * Math.sin(offset) + 0.11 * x - 0.055 * z + 0.28 * r
    const top = Math.min(y * s, cap) - 0.024 * Math.exp(-170 * (x + z * 0.11) ** 2)
    const side = Math.min(x * s, 0.43 - 0.17 * y + 0.14 * z)
    p.setXYZ(i, side + y * 0.14, top, z * s + 0.06 * x)
  }
  const result = mergeVertices(base)
  result.computeVertexNormals()
  base.dispose()
  return result
}
