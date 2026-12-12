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
