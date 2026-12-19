import * as T from 'three/webgpu'
import {
  cameraPosition,
  dFdx,
  dFdy,
  dot,
  float,
  normalWorld,
  outputStruct,
  positionWorld,
  screenUV,
  uniform,
  vec2,
  vec4,
} from 'three/tsl'

const codes = { sky: 0, land: 1, stone: 2, plant: 3, water: 4, metal: 5, signal: 6, grass: 7, turf: 8 }
type Surface = keyof typeof codes

// Keep the history per stage and commit only a completed submission. Matrices
// on the CPU are double precision. Apply the floating-origin delta before the
// upload, so crossing a cell boundary is not an 8 km object displacement.
export class CameraHistory {
  readonly previous = uniform(new T.Matrix4())
  readonly valid = uniform(0)
  private readonly viewProjection = new T.Matrix4()
  private readonly origin = new T.Vector3()
  private time = -Infinity
  private width = 0
  private height = 0
  reset() {
    this.time = -Infinity
  }
  begin(t: number, origin: T.Vector3, width: number, height: number) {
    const continuous = t >= this.time && t - this.time <= 0.125
    this.valid.value = continuous && width === this.width && height === this.height ? 1 : 0
    const offset = this.previous.value.makeTranslation(
      origin.x - this.origin.x,
      origin.y - this.origin.y,
      origin.z - this.origin.z,
    )
    offset.premultiply(this.viewProjection)
  }
  commit(t: number, camera: T.Camera, origin: T.Vector3, width: number, height: number) {
    this.time = t
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.origin.copy(origin)
    this.width = width
    this.height = height
  }
}

const buffers = new WeakMap<T.RenderTarget, CameraHistory>()
export function surfaceTarget(history?: CameraHistory) {
  const target = new T.RenderTarget(1, 1, {
    count: history ? 3 : 1,
    type: history ? T.HalfFloatType : T.UnsignedByteType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    depthTexture: new T.DepthTexture(1, 1, T.FloatType),
  })
  target.texture.name = 'opaque-hdr'
  if (history) {
    buffers.set(target, history)
    target.textures[1].name = 'normal-material'
    target.textures[2].name = 'velocity-shadow-lod'
  }
  return target
}

// Everlight uses fragmentNode to keep custom lighting out of depth-only shaders.
// In r187 this bypasses the standard MRT hook. Add attachments here only for
// our opaque target. Shadows, RTT skies and mirrors keep their own outputs.
export class SurfaceMaterial extends T.MeshBasicNodeMaterial {
  constructor(
    private readonly surface: Surface,
    private readonly shadow?: T.Node<'float'>,
    private readonly band = 0,
  ) {
    super()
  }
  override setupOutput(builder: T.NodeBuilder, fragment: T.Node) {
    const hdr = super.setupOutput(builder, fragment)
    const target = builder.renderer.getRenderTarget()
    const history = target && buffers.get(target)
    if (!history) return hdr
    if (this.surface === 'sky') return outputStruct(hdr, vec4(0), vec4(0, 0, 1, 0))

    // Some vegetation and the water grid have no normal attribute. Use the
    // deformed triangle there, orienting its face towards the eye on both APIs.
    const face = dFdy(positionWorld).cross(dFdx(positionWorld))
    const direction = dot(face, cameraPosition.sub(positionWorld)).sign()
    const normal =
      builder.geometry!.hasAttribute('normal') && this.surface !== 'turf'
        ? normalWorld
        : face.mul(direction).div(face.length().max(1e-15))
    const clip = history.previous.mul(vec4(positionWorld, 1))
    const uv = clip.xy.div(clip.w.max(1e-6)).mul(vec2(0.5, -0.5)).add(0.5)
    const velocity = screenUV
      .sub(uv)
      .clamp(-2, 2)
      .mul(history.valid)
      .mul(clip.w.greaterThan(0).toFloat())
    return outputStruct(
      hdr,
      vec4(normal, codes[this.surface]),
      vec4(velocity, this.shadow ?? float(1), this.band),
    )
  }
}
