import { Plane, Vector4, type Camera } from 'three/webgpu'

// The reflector in Three r187 replaces projection row 3 for a forward
// near plane. With reversed Z, the visible half-space is z_clip <= w_clip.
// Rebuild the mirrored projection before culling, without changing Three.
export function reversedWaterProjection(camera: Camera, level: number) {
  const plane = new Plane()
  const clip = new Vector4()
  const corner = new Vector4()
  return (reflected: Camera, originY = 0) => {
    const projection = reflected.projectionMatrix.copy(camera.projectionMatrix)
    const e = projection.elements
    // Match ReflectorNode's horizontal flip for off-axis projections.
    e[8] *= -1
    e[12] *= -1
    const inverse = reflected.projectionMatrixInverse.copy(projection).invert()
    plane.normal.set(0, 1, 0)
    plane.constant = originY - level
    plane.applyMatrix4(reflected.matrixWorldInverse)
    const { x, y, z } = plane.normal
    clip.set(x, y, z, plane.constant)
    // Far depth is zero for both WebGPU and WebGL with EXT_clip_control.
    corner.set(Math.sign(x), Math.sign(y), 0, 1).applyMatrix4(inverse)
    const distance = clip.dot(corner)
    if (distance < 1e-7) return false
    clip.multiplyScalar(1 / distance)
    // r3 = r4 - plane / (plane dot q). Indices are column-major.
    e[2] = e[3] - clip.x
    e[6] = e[7] - clip.y
    e[10] = e[11] - clip.z
    e[14] = e[15] - clip.w
    inverse.copy(projection).invert()
    return true
  }
}
