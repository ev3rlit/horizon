import * as T from 'three/webgpu'

// The 8.4 km directional map cannot resolve a 30 cm pebble. Use a second,
// rock-only depth layer near the eye. Snap in *light space* so the texel
// lattice does not slip over the ground. The shader fades before the edge.
export const rockLayer = 1
export const rangeLayer = 2
export const boulderLayer = 3
export const apronLayer = 4
export function contactMap(mode: 'rocks' | 'gravel' | 'boulders' | 'apron' = 'rocks') {
  const gravel = mode === 'gravel',
    boulders = mode === 'boulders',
    apron = mode === 'apron'
  const light = new T.DirectionalLight()
  const s = light.shadow
  light.castShadow = true
  s.camera.layers.set(apron ? apronLayer : boulders ? boulderLayer : rockLayer)
  s.mapSize.set(2048, 2048)
  const span = apron ? 64 : gravel ? 9 : boulders ? 208 : 192
  Object.assign(s.camera, { left: -span, right: span, bottom: -span, top: span, near: 1, far: 12000 })
  s.camera.updateProjectionMatrix()
  s.autoUpdate = false
  s.normalBias = apron ? 0.004 : gravel ? 0.006 : boulders ? 0.25 : 0.055
  s.bias = apron ? -0.00000023 : gravel ? -0.00000021 : boulders ? -0.0000034 : -0.000003
  s.radius = apron ? 0.87 : gravel ? 0.81 : boulders ? 0.74 : 2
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
      // Light-space depth spans 12 km. Advancing along a sun ray cannot
      // move its shadow in the orthographic map. Re-anchor only once
      // every 2 km, still leaving at least 5 km in either direction.
      center.addScaledVector(direction, Math.round(eye.dot(direction) / 2000) * 2000).sub(origin)
      if (!changed && center.equals(light.target.position)) return
      light.target.position.copy(center)
      light.position.copy(center).addScaledVector(direction, 6000)
      s.needsUpdate = true
    },
  }
}
