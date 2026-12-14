import * as T from 'three/webgpu'

// The 8.4 km directional map cannot resolve a 30 cm pebble. Use a second,
// rock-only depth layer near the eye. Snap in *light space* so the texel
// lattice does not slip over the ground. The shader fades before the edge.
export const rockLayer = 1
export const rangeLayer = 2
export const boulderLayer = 3
export function contactMap(mode: 'rocks' | 'gravel' | 'boulders' = 'rocks') {
  const gravel = mode === 'gravel',
    boulders = mode === 'boulders'
  const light = new T.DirectionalLight()
  const s = light.shadow
  light.castShadow = true
  s.camera.layers.set(boulders ? boulderLayer : rockLayer)
  s.mapSize.set(2048, 2048)
  const span = gravel ? 32 : boulders ? 320 : 192
  Object.assign(s.camera, { left: -span, right: span, bottom: -span, top: span, near: 1, far: 12000 })
  s.camera.updateProjectionMatrix()
  s.autoUpdate = false
  s.normalBias = gravel ? 0.004 : 0.055
  s.bias = gravel ? -0.00000034 : -0.000003
  s.radius = gravel ? 0.65 : boulders ? 0.78 : 2
  const right = new T.Vector3(),
    up = new T.Vector3(),
    center = new T.Vector3()
  const y = new T.Vector3(0, 1, 0)
  // Each snapped cell is exactly 256 texels. Project onto the plane
  // perpendicular to sunlight so depth also stays fixed on each cell.
  const step = span / 4
  const snap = (value: number) => Math.round(value / step) * step
  return {
    light,
    align(eye: T.Vector3, direction: T.Vector3, changed: boolean, origin: T.Vector3) {
      right.crossVectors(y, direction).normalize()
      up.crossVectors(direction, right)
      center
        .copy(right)
        .multiplyScalar(snap(eye.dot(right)))
        .addScaledVector(up, snap(eye.dot(up)))
      center.addScaledVector(direction, snap(eye.dot(direction))).sub(origin)
      if (!changed && center.equals(light.target.position)) return
      light.target.position.copy(center)
      light.position.copy(center).addScaledVector(direction, 6000)
      s.needsUpdate = true
    },
  }
}
