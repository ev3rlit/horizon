import { BufferAttribute, type BufferGeometry, Vector3 } from 'three/webgpu'
import { smooth } from '../engine/time'

// Folding a cut into the terrain can turn a horizontal cap into a wall.
// Compare the differential drop with each edge's original length. A
// rigid translation of the scan leaves its measured shading untouched.
export function refitRim(g: BufferGeometry, measured: Float32Array, drop: Float32Array) {
  const weights = new Float32Array(drop.length)
  const points = g.getAttribute('position').array
  const indices = g.index!.array
  function shear(a: number, b: number) {
    const delta = drop[a] - drop[b]
    if (!delta) return 0
    const i = a * 3,
      j = b * 3
    const length = Math.hypot(
      points[i] - points[j],
      points[i + 1] - points[j + 1] + delta,
      points[i + 2] - points[j + 2],
    )
    return Math.abs(delta) / Math.max(1e-6, length)
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    if (!drop[a] && !drop[b] && !drop[c]) continue
    const weight = smooth(0.18, 1.28, Math.max(shear(a, b), shear(b, c), shear(c, a)))
    for (let j = i; j < i + 3; j++) weights[indices[j]] = Math.max(weights[indices[j]], weight)
  }
  g.computeVertexNormals()
  const actual = g.getAttribute('normal')
  const n = new Vector3(),
    target = new Vector3()
  for (let i = 0; i < weights.length; i++) {
    n.fromArray(measured, 3 * i)
    const weight = weights[i]
    if (weight && target.fromBufferAttribute(actual, i).lengthSq() > 0) {
      n.lerp(target, weight)
      if (n.lengthSq() < 1e-10) n.copy(target)
      n.normalize()
    }
    actual.setXYZ(i, n.x, n.y, n.z)
  }
  g.setAttribute('strain', new BufferAttribute(weights, 1))
}
