import * as T from 'three/webgpu'
import { hash } from '../engine/terrain'
import type { Tuft } from '../engine/meadow'

// No alpha test or crossed billboards. A leaf is a tapered bent ribbon.
// UV stores palette variation and height along the blade for the shader.
export function stems(family: Tuft['family']) {
  const positions: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  function vertex(x: number, y: number, z: number, tone: number, bend: number) {
    positions.push(x, y, z)
    uv.push(tone, bend)
    return positions.length / 3 - 1
  }
  const count = family === 'sedge' ? 18 : family === 'fescue' ? 13 : 11
  for (let i = 0; i < count; i++) {
    const rnd = (n: number) => hash(i, n, 91)
    const a = 2.39996 * i
    const ox = Math.cos(a),
      oz = Math.sin(a)
    const angle = a + 1.2 * rnd(2),
      dx = Math.sin(angle),
      dz = -Math.cos(angle)
    const blossom = family === 'cotton' && i < 3
    const radius = Math.sqrt(rnd(3)) * 0.33
    const height = blossom ? 0.91 + 0.31 * rnd(8) : (0.34 + rnd(4) * 0.76) * (1.2 - radius)
    const width = blossom ? 0.011 : 0.012 + 0.024 * rnd(5)
    const bow = blossom ? 0.08 : 0.04 + 0.43 * rnd(6)
    const root = positions.length / 3
    const tone = 0.05 + 0.9 * rnd(1)
    if (family === 'fescue') {
      // A compact tuft. Narrow radiating blades with different lean,
      // root width and height still show parallax at grazing angles.
      const w = 0.032 + rnd(5) * 0.032
      for (const s of [-1, 1])
        vertex(ox * radius + s * w * dx, -height * 0.22, oz * radius + s * w * dz, tone, 0)
      vertex(ox * (radius + bow * 0.76), height, oz * (radius + bow * 0.76), tone, 1)
      indices.push(root, root + 1, root + 2)
      continue
    }
    for (const t of [-0.17, 0.52, 1]) {
      const w = width * (1 - Math.max(0, t) * 0.66)
      const x = ox * (radius + bow * t * t),
        z = oz * (radius + bow * t * t)
      if (t === 1) {
        vertex(x, height, z, tone, 1)
        if (blossom) {
          // A small pale seed head, with closed sides and a faceted cap.
          const base = vertex(x, height - 0.024, z, 1.8, 1)
          const top = vertex(x, height + 0.115, z, 1.98, 1)
          for (let j = 0; j < 5; j++) {
            const phase = (Math.PI * 2 * j) / 5
            vertex(x + Math.cos(phase) * 0.042, height + 0.05, z + Math.sin(phase) * 0.042, 1.92, 1)
            const k = top + 1 + j,
              l = top + 1 + ((j + 1) % 5)
            indices.push(base, k, l, top, l, k)
          }
        }
      } else {
        for (const sign of [-1, 1])
          vertex(x + sign * w * dx, height * t, z + sign * w * dz, tone, Math.max(0, t))
      }
    }
    indices.push(root, root + 1, root + 2, root + 1, root + 3, root + 2, root + 2, root + 3, root + 4)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

// The position shader bends a vertex *after* the instance transform. Its
// displacement is bounded in metres, even for a tiny plant. Inflate each
// recomputed batch sphere once, including after a change of local origin.
// 0.24 * (0.5 * 0.9 + 0.16 + 0.25) * length([1, 0, 0.36]) < 0.22.
const sway = 0.22
export class LeafBatch extends T.InstancedMesh {
  maxTuftRadius = 0

  override computeBoundingSphere() {
    super.computeBoundingSphere()
    this.boundingSphere!.radius += sway
  }

  updateVisibility(eye: T.Vector3, scale: number) {
    if (!this.boundingSphere) this.computeBoundingSphere()
    const { center, radius } = this.boundingSphere!
    const x = center.x - eye.x,
      z = center.z - eye.z
    // Horizontal separation bounds the distance from below even for a
    // planar reflection. Keep the entire group if one tuft may span 1 px.
    const limit = radius + 2 * this.maxTuftRadius * scale
    this.visible = x * x + z * z <= limit * limit
  }
}

export function leafBatch(rows: Tuft[], material: T.Material, shape: T.BufferGeometry) {
  const mesh = new LeafBatch(shape, material, rows.length)
  const transform = new T.Object3D()
  const radius = shape.boundingSphere!.radius
  rows.forEach(({ center, height, width, yaw }, i) => {
    mesh.maxTuftRadius = Math.max(mesh.maxTuftRadius, radius * Math.max(width, height) + sway)
    transform.position.set(...center)
    transform.scale.set(width, height, width)
    transform.rotation.set(0, yaw, 0)
    transform.updateMatrix()
    mesh.setMatrixAt(i, transform.matrix)
  })
  mesh.userData.generators = rows.map((t) => t.id.split('/')[0])
  mesh.receiveShadow = true
  return mesh
}
