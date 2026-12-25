import * as T from 'three/webgpu'
import { hash } from '../../packages/engine/src/terrain'
import type { Tuft } from '../../packages/engine/src/meadow'

// No alpha test or crossed billboards. A leaf is a tapered bent ribbon.
// UV stores palette variation and height along the blade for the shader.
export function stems(family: Tuft['family'], alpine = false) {
  const positions: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  function vertex(x: number, y: number, z: number, tone: number, bend: number) {
    positions.push(x, y, z)
    uv.push(tone, bend)
    return positions.length / 3 - 1
  }
  const count = family === 'sedge' ? 18 : 11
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
    const width = blossom ? (alpine ? 0.005 : 0.011) : 0.012 + 0.024 * rnd(5)
    const bow = blossom ? 0.08 : 0.04 + 0.43 * rnd(6)
    const root = positions.length / 3
    const tone = 0.05 + 0.9 * rnd(1)
    for (const t of [-0.17, 0.52, 1]) {
      const w = width * (1 - Math.max(0, t) * 0.66)
      const x = ox * (radius + bow * t * t),
        z = oz * (radius + bow * t * t)
      if (t === 1) {
        vertex(x, height, z, tone, 1)
        if (blossom && alpine) {
          // Narrow spent florets around a curved, pear-shaped seed head.
          // Keep tufts asymmetric so their tips do not flash as diamonds.
          const sides = 8
          const base = positions.length / 3
          for (const [j, [dy, r]] of [
            [-0.027, 0.003],
            [0.011, 0.024],
            [0.046, 0.018],
            [0.065, 0.004],
          ].entries()) {
            for (let k = 0; k < sides; k++) {
              const theta = ((k + j * 0.17) * Math.PI * 2) / sides
              const u = r * (0.69 + 0.47 * rnd(j * 13 + k + 16))
              const v = vertex(
                x + Math.cos(theta) * u + dy * 0.17,
                height + dy,
                z + Math.sin(theta) * u,
                1.35 + 0.148 * j,
                1,
              )
              if (j) {
                const next = base + j * sides + ((k + 1) % sides)
                indices.push(v - sides, v, next - sides, next - sides, v, next)
              }
            }
          }
          for (let k = 0; k < 26; k++) {
            const a = k * 2.39996,
              dx = Math.cos(a),
              dz = Math.sin(a)
            const u = 0.016 + rnd(318 + k) * 0.016,
              v = 0.024 + rnd(362 + k) * 0.054
            const n = vertex(x + dx * 0.007, height - 0.004, z + dz * 0.007, 1.44, 1)
            vertex(x + dx * u - dz * 0.004, height + v * 0.69, z + dz * u + dx * 0.004, 1.72, 1)
            vertex(x + dx * u * 0.85 + 0.013, height + v, z + dz * u * 0.85, 1.86, 1)
            indices.push(n, n + 1, n + 2)
          }
        } else if (blossom) {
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

// U below 1 identifies grass, 1.8 cotton, 2..3 a folded leaf and 3..4 a
// straw panicle. Every blade is real double-sided geometry with a fixed root.
export function alpineTuft(variant: number) {
  const xyz: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const vertex = (x: number, y: number, z: number, tone: number) => {
    xyz.push(x, y, z)
    uv.push(tone, Math.max(0, y))
    return xyz.length / 3 - 1
  }
  const herb = variant >= 4
  const blades = herb ? 5 : 17 + variant * 2
  for (let i = 0; i < blades; i++) {
    const r = (k: number) => hash(i, k, 1832 + variant * 79)
    const phase = i * 2.399963 + variant * 1.7 + 0.44 * r(18)
    const ux = Math.cos(phase),
      uz = Math.sin(phase)
    const radius = 0.035 + Math.sqrt(r(2)) * (herb ? 0.16 : 0.34)
    const length = (herb ? 0.33 + 0.43 * r(10) : 0.42 + 0.69 * r(1)) * (1.08 - 0.68 * radius)
    const withSeed = !herb && i === 0 && variant === 2
    const h = withSeed ? 1.29 : length
    const t = r(11) * 0.79 + 0.1
    const angle = phase + r(3) * 1.85
    const bow = (herb ? 0.18 : withSeed ? 0.11 : 0.52) * (0.26 + 0.78 * r(4))
    const width = herb ? 0.009 : 0.009 + 0.018 * r(5)
    const point = (s: number) => [
      ux * (radius + s * s * bow) + s * s * 0.075,
      h * s,
      uz * (radius + s * s * bow),
    ]
    let last = -1
    for (const s of [-0.28, 0.38, 0.76, 1]) {
      const [x, y, z] = point(s)
      const w = width * (1 - Math.max(0, s) * 0.71)
      const dx = w * Math.sin(angle + s * 0.89),
        dz = -w * Math.cos(angle + s * 0.89)
      const v = vertex(x - dx, y, z - dz, t)
      if (s === 1) {
        indices.push(last, last + 1, v)
        break
      }
      vertex(x + dx, y, z + dz, t + 0.07)
      if (last >= 0) indices.push(last, last + 1, v, last + 1, v + 1, v)
      last = v
    }
    if (herb) {
      // Alternating pairs, creased at the midrib. The row of centre
      // vertices catches skylight as a leaf turns in the wind.
      for (let j = 0; j < 6; j++) {
        const s = 0.19 + j * 0.129
        const [x, y, z] = point(s)
        const a = phase + j * 2.36 + 0.38 * r(21 + j),
          dx = Math.sin(a),
          dz = Math.cos(a)
        const l = (0.13 + 0.17 * r(47 + j)) * (1.1 - 0.32 * s),
          w = l * (variant === 4 ? 0.25 : 0.34)
        const rise = 0.047 + 0.08 * r(12 + j)
        const color = 2 + 0.85 * r(30 + j)
        const b = vertex(x, y, z, color)
        const qx = x + dx * l * 0.51,
          qz = z + dz * l * 0.51,
          qy = y + rise * 0.93
        vertex(qx + dz * w, qy, qz - dx * w, color + 0.06)
        vertex(qx, qy - 0.024, qz, color + 0.13)
        vertex(qx - dz * w, qy, qz + dx * w, color)
        vertex(x + dx * l, y + rise * 0.87, z + dz * l, color + 0.12)
        indices.push(b, b + 1, b + 2, b, b + 2, b + 3, b + 1, b + 4, b + 2, b + 2, b + 4, b + 3)
      }
    } else if (withSeed) {
      for (let j = 0; j < 6; j++) {
        const [x, y, z] = point(0.874 + j * 0.024)
        const a = phase + 2.4 * j
        const b = vertex(x, y, z, 3.16)
        vertex(x + 0.017 * Math.cos(a), y + 0.037, z + 0.017 * Math.sin(a), 3.34)
        vertex(x + 0.008 * Math.cos(a + 0.36), y + 0.091, z + 0.008 * Math.sin(a + 0.36), 3.73)
        indices.push(b, b + 1, b + 2)
      }
    }
  }
  const shape = new T.BufferGeometry()
  shape.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  shape.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  shape.setIndex(indices)
  shape.computeVertexNormals()
  shape.computeBoundingSphere()
  return shape
}

// The position shader bends a vertex *after* the instance transform. Its
// displacement is bounded in metres, even for a tiny plant. Inflate each
// recomputed batch sphere once, including after a change of local origin.
// 0.24 * (0.5 * 0.9 + 0.16 + 0.25) * length([1, 0, 0.36]) < 0.22.
const sway = 0.22
export class LeafBatch extends T.InstancedMesh {
  maxTuftRadius = 0
  // A batch with its own stemRoot also owns a copy of its small source
  // mesh. A different authoring group must never overwrite that attribute.
  get liftMargin() {
    return this.geometry.hasAttribute('stemRoot') ? 0.423 : 0
  }
  override dispose() {
    if (this.geometry.hasAttribute('stemRoot')) this.geometry.dispose()
    super.dispose()
  }

  override computeBoundingSphere() {
    super.computeBoundingSphere()
    this.boundingSphere!.radius += sway + this.liftMargin
  }

  updateVisibility(eye: T.Vector3, scale: number, reach?: number, orthographic = false) {
    if (!this.boundingSphere) this.computeBoundingSphere()
    const { center, radius } = this.boundingSphere!
    const x = center.x - eye.x,
      z = center.z - eye.z
    // Horizontal separation bounds the distance from below even for a
    // planar reflection. Keep the entire group if one tuft may span 1 px.
    const limit = radius + 2 * this.maxTuftRadius * scale
    const planar = x * x + z * z
    this.visible =
      (orthographic ? 2 * this.maxTuftRadius * scale >= 1 : planar <= limit * limit) &&
      (reach === undefined || planar + (center.y - eye.y) ** 2 <= (radius + reach) ** 2)
  }
}

export function leafBatch(
  rows: Tuft[],
  material: T.Material,
  shape: T.BufferGeometry,
  habitat?: (x: number, z: number) => { habitat: number },
) {
  const roots = habitat ? new Float32Array(4 * rows.length) : undefined
  const basis = roots ? shape.clone() : shape
  if (roots) basis.setAttribute('stemRoot', new T.InstancedBufferAttribute(roots, 4))
  const mesh = new LeafBatch(basis, material, rows.length)
  const transform = new T.Object3D()
  const radius = shape.boundingSphere!.radius
  rows.forEach(({ center, height, width, yaw }, i) => {
    if (roots && habitat) {
      roots.set(center, i * 4)
      roots[i * 4 + 3] = habitat(center[0], center[2]).habitat
    }
    mesh.maxTuftRadius = Math.max(
      mesh.maxTuftRadius,
      radius * Math.max(width, height) + sway + mesh.liftMargin,
    )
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
