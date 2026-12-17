import * as T from 'three/webgpu'
import { float, Fn } from 'three/tsl'

type FilterInputs = {
  depthTexture: T.DepthTexture
  shadowCoord: T.Node<'vec3'>
  shadow: T.DirectionalLightShadow
  depthLayer: T.Node<'uint'> | null
}

// r187's ShadowNode deduplicates by animation tick. A seek, a capture and
// its restore can all happen on the same tick, with different light-space
// cells. Give an explicitly invalidated map the ID of the current render,
// without advancing Three's global clock or changing any other node.
export class SubmissionShadow extends T.ShadowNode {
  constructor(private readonly source: T.DirectionalLight) {
    super(source, null)
  }
  // r187 puts textureSampleCompare inside the frustum branch. A quad at
  // that edge has divergent control flow and no defined implicit gradients.
  // Keep Three's PCF taps and frustum convention, evaluate the taps first.
  setupShadowFilter(
    _builder: T.NodeBuilder,
    { filterFn, ...inputs }: FilterInputs & { filterFn: (args: FilterInputs) => T.Node<'float'> },
  ) {
    const p = inputs.shadowCoord
    return Fn(() => {
      const filtered = filterFn(inputs).toVar()
      const inside = p.x
        .greaterThanEqual(0)
        .and(p.x.lessThanEqual(1))
        .and(p.y.greaterThanEqual(0))
        .and(p.y.lessThanEqual(1))
        .and(p.z.lessThanEqual(1))
      return inside.select(filtered, float(1))
    })()
  }
  override updateBefore(frame: T.NodeFrame) {
    const { autoUpdate, needsUpdate } = this.source.shadow
    if (!autoUpdate && !needsUpdate) return
    const local: T.NodeFrame = Object.create(frame)
    local.frameId = frame.renderId
    return super.updateBefore(local)
  }
}

// The 8.4 km directional map cannot resolve a 30 cm pebble. Use a second,
// rock-only depth layer near the eye. Snap in *light space* so the texel
// lattice does not slip over the ground. The shader fades before the edge.
export const rockLayer = 1
export const turfShadowLayer = 4
export function contactMap(foliage = false) {
  // One shadow texel represents 8.8 mm in the turf and 18.75 cm on
  // stone. The cell always moves an integer number of shadow texels.
  const radius = foliage ? 9 : 192
  const depth = foliage ? 32 : 6000
  const light = new T.DirectionalLight()
  const s = light.shadow
  light.castShadow = true
  s.camera.name = foliage ? 'turf-shadow' : 'stone-shadow'
  s.camera.layers.set(foliage ? turfShadowLayer : rockLayer)
  s.mapSize.set(2048, 2048)
  Object.assign(s.camera, {
    left: -radius,
    right: radius,
    bottom: -radius,
    top: radius,
    near: 1,
    far: 2 * depth,
  })
  s.camera.updateProjectionMatrix()
  s.autoUpdate = false
  s.normalBias = foliage ? 0 : 0.055
  s.bias = foliage ? -0.000155 : -0.000003
  s.radius = foliage ? 1.36 : 2
  const right = new T.Vector3(),
    up = new T.Vector3(),
    center = new T.Vector3()
  const y = new T.Vector3(0, 1, 0)
  // Each snapped cell is exactly 256 texels. Project onto the plane
  // perpendicular to sunlight so depth also stays fixed on each cell.
  const cell = radius / 4
  const snap = (value: number) => Math.round(value / cell) * cell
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
      if (!foliage && !changed && center.equals(light.target.position)) return
      light.target.position.copy(center)
      light.position.copy(center).addScaledVector(direction, depth)
      s.needsUpdate = true
    },
  }
}
