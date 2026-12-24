import * as T from 'three/webgpu'
import {
  cameraFar,
  cameraNear,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  float,
  fwidth,
  ivec2,
  max,
  min,
  mix,
  perspectiveDepthToViewZ,
  orthographicDepthToViewZ,
  positionView,
  positionWorld,
  refract,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  texture,
  textureLoad,
  vec2,
  vec4,
} from 'three/tsl'

export const riverLayer = 5

// The HDR target is also the refraction source. Only a stage that uses this
// effect needs a shader-readable depth texture. WebGL resolves it on unbind.
export function riverSource(gpu: T.WebGPURenderer, orthographic = false) {
  const depth = new T.DepthTexture(1, 1, T.FloatType)
  const target = new T.RenderTarget(1, 1, {
    type: T.HalfFloatType,
    samples: gpu.samples,
    depthTexture: depth,
  })
  return {
    target,
    depth,
    samples: gpu.coordinateSystem === T.WebGPUCoordinateSystem ? Math.max(gpu.samples, 1) : 1,
    reversed: gpu.reversedDepthBuffer,
    orthographic,
  }
}
export type RiverSource = ReturnType<typeof riverSource>

const ior = 1.333
type Scalar = T.Node<'float'>

// A fixed bank profile breaks up the transition without moving it with
// the waves. With shader depth tests the last millimetres also need a
// coverage ramp when the artist sets the optical transition to zero.
export function riverCoverage(
  noise: T.Texture,
  xz: T.Node<'vec2'>,
  depth: Scalar,
  shoreDepth: Scalar,
  shaderDepth: boolean,
) {
  const profile = texture(noise, xz.mul(0.048))
    .g.mul(0.44)
    .add(texture(noise, xz.mul(0.251)).g.mul(0.23))
  const fraction = depth.div(shoreDepth.max(0.000001))
  const optical = smoothstep(profile.mul(0.12), profile.add(0.59), fraction)
  const coverage = shoreDepth.greaterThan(0).select(optical, float(1))
  return shaderDepth ? coverage.mul(smoothstep(0, 0.004, depth)) : coverage
}

// The surface is still a plane. Add the slopes of short crossing wave trains
// in metres, fading wavelengths the current pixel can no longer resolve.
export function riverRipples(flow: T.Node<'vec2'>, time: Scalar, variation: Scalar) {
  const slope = (angle: number, wavelength: number, amplitude: number) => {
    const dir = vec2(Math.cos(angle), Math.sin(angle))
    const k = (2 * Math.PI) / wavelength
    const phase = dot(flow, dir)
      .mul(k)
      .sub(time.mul(Math.sqrt(9.81 * k)))
      .add(variation.mul(5.7))
    const visible = smoothstep(0.75, 2.8, fwidth(phase)).oneMinus()
    return dir.mul(phase.cos().mul(amplitude).mul(visible))
  }
  return slope(0.45, 0.47, 0.026)
    .add(slope(-0.82, 0.31, 0.024))
    .add(slope(-0.17, 0.142, 0.018))
    .add(slope(1.13, 0.089, 0.014))
}

// Unpolarized dielectric reflectance for the air-to-water interface.
export function waterFresnel(cosine: Scalar) {
  const t = cosine
    .pow2()
    .oneMinus()
    .mul(-1 / (ior * ior))
    .add(1)
    .sqrt()
  const s = cosine.sub(t.mul(ior)).div(cosine.add(t.mul(ior)))
  const p = cosine.mul(ior).sub(t).div(cosine.mul(ior).add(t))
  return s.pow2().add(p.pow2()).mul(0.5)
}

export function waterTransmittance(metres: Scalar, extinction: T.Node<'vec3'>) {
  return extinction.mul(metres.max(0).negate()).exp()
}

export function riverOptics(
  source: RiverSource,
  ray: T.Node<'vec3'>,
  normal: T.Node<'vec3'>,
  bedDepth: Scalar,
) {
  const closest = source.reversed ? max : min
  function raw(pixel: T.Node<'ivec2'>) {
    // Keep dry silhouettes out of the transmission even if just one MSAA
    // sample is in front of the water. Averages are not geometric depths.
    let depth = textureLoad(source.depth, pixel, 0).r
    for (let i = 1; i < source.samples; i++)
      depth = closest(depth, textureLoad(source.depth, pixel, i).r)
    return depth
  }
  const viewZ = source.orthographic ? orthographicDepthToViewZ : perspectiveDepthToViewZ
  const linear = (d: Scalar) => viewZ(d, cameraNear, cameraFar).negate()
  const eyeHeight = cameraPosition.y.sub(positionWorld.y).max(0)
  const z = positionView.z.negate().max(0.0001)
  const scene = linear(raw(ivec2(screenCoordinate)))
  // Similar triangles in camera space recover vertical metres, even with a
  // pitched camera. A negative value means dry foreground, not a shallow bed.
  // A grazing view through a shallow bar can hit the opposite bank. Bound
  // the initial estimate by the bed directly beneath the surface triangle.
  const slope = ray.y.negate().max(0)
  const depth = (source.orthographic ? scene.sub(z).mul(slope) : scene.sub(z).mul(eyeHeight).div(z)).clamp(0, 32).min(bedDepth)
  const direction = refract(ray, normal, 1 / ior)
  const down = direction.y.negate().max(0.1)
  const viewDirection = cameraViewMatrix.mul(vec4(direction, 0)).xyz
  const start = cameraProjectionMatrix.mul(vec4(positionView, 1))
  const delta = cameraProjectionMatrix.mul(vec4(viewDirection.div(down), 0))
  function project(d: Scalar) {
    const clip = start.add(delta.mul(d))
    const w = clip.w.max(0.0001)
    const uv = clip.xy.div(w).mul(vec2(0.5, -0.5)).add(0.5)
    // Parallel rays have constant clip W. Keep view depth for the bed test.
    return { w: source.orthographic ? z.sub(viewDirection.z.mul(d).div(down)) : w, uv }
  }
  function footprint(uv: T.Node<'vec2'>) {
    const p = uv.mul(screenSize).sub(0.5)
    const base = p.floor()
    const f = p.fract()
    const tap = (x: number, y: number) =>
      raw(ivec2(base.add(vec2(x, y)).clamp(vec2(0), screenSize.sub(1))))
    const a = tap(0, 0),
      b = tap(1, 0),
      c = tap(0, 1),
      d = tap(1, 1)
    // Interpolate in projected depth. The closest tap vetoes dry objects
    // independently, including a silhouette touching only one MSAA sample.
    return {
      center: linear(mix(mix(a, b, f.x), mix(c, d, f.x), f.y)),
      nearest: linear(closest(closest(a, b), closest(c, d))),
    }
  }
  // A hardware depth field is affine in screen coordinates on one plane.
  // Multiplying its inverse-view-depth error by clip W makes the residual
  // affine in vertical travel too. A secant through two projected samples
  // then intersects an inclined bed in a single correction.
  const trial = project(depth)
  const probe = footprint(trial.uv)
  const initial = (source.orthographic ? scene.sub(z) : scene.sub(z).div(scene)).max(0)
  const residual = source.orthographic ? probe.center.sub(trial.w) : probe.center.sub(trial.w).div(probe.center)
  const ratio = initial.div(initial.sub(residual).max(0.000001)).clamp(0.35, 2.25)
  const trialEdge = min(trial.uv, trial.uv.oneMinus()).mul(screenSize)
  const submerged = source.orthographic
    ? depth.add(probe.nearest.sub(trial.w).mul(slope)).greaterThan(0)
    : probe.nearest.mul(eyeHeight.add(depth)).greaterThan(eyeHeight.mul(trial.w))
  const corrected = depth.mul(ratio).min(32)
  const { w, uv } = project(corrected)
  const edge = min(uv, uv.oneMinus()).mul(screenSize)
  const offset = screenUV.sub(uv).mul(screenSize).length()
  const inside = smoothstep(0.5, offset.mul(0.45).clamp(4, 42), min(edge.x, edge.y))

  // Validate all four texels used by the bilinear color tap. Test against
  // the surface on the *new* ray, not the depth of the original pixel.
  const { nearest } = footprint(uv)
  const hit = source.orthographic
    ? corrected.add(nearest.sub(w).mul(slope))
    : eyeHeight.add(corrected).mul(nearest.div(w)).sub(eyeHeight)
  // A discontinuity or an off-screen hit fades to undistorted transmission.
  // Do not lerp UVs across a foreground object.
  const error = hit.sub(corrected).abs().div(corrected.add(0.05))
  const confidence = inside
    .mul(smoothstep(0.5, 4, min(trialEdge.x, trialEdge.y)))
    .mul(submerged.select(1, 0))
    .mul(smoothstep(0.002, 0.025, hit))
    .mul(smoothstep(0.1, 0.5, error).oneMinus())
  const color = source.target.texture
  const transmitted = mix(texture(color, screenUV).rgb, texture(color, uv.clamp()).rgb, confidence)
  const path = mix(depth, corrected, confidence).div(down)
  return { depth, path, transmitted, confidence }
}
