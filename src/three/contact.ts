import * as T from 'three/webgpu'

// The 8.4 km directional map cannot resolve a 30 cm pebble. Use a second,
// rock-only depth layer near the eye. Snap in *light space* so the texel
// lattice does not slip over the ground. The shader fades before the edge.
export const rockLayer = 1
export function contactMap() {
  const light = new T.DirectionalLight()
  const s = light.shadow
  light.castShadow = true
  s.camera.layers.set(rockLayer)
  s.mapSize.set(2048, 2048)
  Object.assign(s.camera, { left: -192, right: 192, bottom: -192, top: 192, near: 1, far: 12000 })
  s.camera.updateProjectionMatrix()
  s.autoUpdate = false
  s.normalBias = 0.055
  s.bias = -0.000003
  s.radius = 2
  const right = new T.Vector3(),
    up = new T.Vector3(),
    center = new T.Vector3()
  const y = new T.Vector3(0, 1, 0)
  // Each snapped cell is exactly 256 texels. Project onto the plane
  // perpendicular to sunlight so depth also stays fixed on each cell.
  const snap = (value: number) => Math.round(value / 48) * 48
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
