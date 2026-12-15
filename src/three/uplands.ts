import type * as T from 'three/webgpu'
import {
  Fn,
  If,
  cameraPosition,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl'
import type { Daylight } from './daylight'
import { relative, bedrock, scanPlane, type Finish } from './scan-material'
import type { ScanLayers, Tile } from './scan-pack'

type RGB = T.Node<'vec3'>
type V2 = T.Node<'vec2'>
type Scalar = T.Node<'float'>
function mixLayer(a: Finish, b: Finish, f: Scalar): Finish {
  return {
    tone: mix(a.tone, b.tone, f),
    gradient: mix(a.gradient, b.gradient, f),
    ao: mix(a.ao, b.ao, f),
    roughness: mix(a.roughness, b.roughness, f),
    height: mix(a.height, b.height, f),
  }
}
function soil(layers: ScanLayers, name: Tile, q: V2, footprint: [V2, V2], split?: Scalar): Finish {
  const metres = layers.info(name).extent[0]
  const uv = q.div(metres)
  const rotate = (v: V2) =>
    vec2(v.x.mul(0.6).sub(v.y.mul(0.8)), v.x.mul(0.8).add(v.y.mul(0.6))).mul(0.853)
  const flip = (v: V2) => vec2(v.x, v.y.negate())
  const dx = footprint[0].div(metres),
    dy = footprint[1].div(metres)
  const s = scanPlane(layers, name, uv, [flip(dx), flip(dy)])
  const a = { ...s, tone: relative(layers, name, s.color) }
  if (!split) return a
  // A second stationary texture basis eliminates long aligned repeats.
  // Rotate its tangent slopes back with the transpose of the UV transform.
  const t = scanPlane(layers, name, rotate(uv).add(vec2(0.42, 0.133)), [
    flip(rotate(dx)),
    flip(rotate(dy)),
  ])
  const g = t.vector.xy
  const gradient = vec3(g.x.mul(0.6).add(g.y.mul(0.8)), 0, g.x.mul(0.8).sub(g.y.mul(0.6)))
  const f = smoothstep(0.26, 0.72, split.add(t.height.sub(s.height).mul(0.43)))
  return mixLayer(a, { ...t, gradient, tone: relative(layers, name, t.color) }, f)
}

type Cover = {
  layers?: ScanLayers
  daylight: Daylight
  p: RGB
  noise: T.Texture
  sun: RGB
  light: Scalar
  pigment: RGB
  slope: RGB
  fill: RGB
  snow: Scalar
  growth: Scalar
  deposit: Scalar
  wet: Scalar
  contact: Scalar
  skyView?: Scalar
}

// Preserve the parent shader's surveyed slopes, regional colours, climate,
// trails and darkening at the water line. All domains are in world metres.
// Keep the outputs separate through the blend: AO is never baked into a
// diffuse texture, and wetness affects both reflectance and roughness.
export function uplandSurface({
  layers,
  daylight,
  p,
  noise,
  sun,
  light,
  pigment,
  slope,
  fill,
  snow,
  growth,
  deposit,
  wet,
  contact,
  skyView,
}: Cover) {
  return Fn(() => {
    let illumination = light
    const n = normalWorld
    let diffuse = pigment,
      grad = slope,
      occlusion: Scalar = float(1),
      rough: Scalar = float(0.8)
    if (layers) {
      const mesa = layers.region === 'desert'
      const view = positionWorld.sub(cameraPosition).length()
      const near = smoothstep(13, 86, view).oneMinus()
      // A smooth vertex normal can expose the sun even where the actual
      // triangle faces away. Near the ground this turns tiny clasts into
      // long parallel stripes. Use the plane supporting the stones, with
      // a soft transition to account for the disc and subpixel roughness.
      const area = cross(dFdx(positionWorld), dFdy(positionWorld))
      const face = area.mul(dot(area, n).sign()).div(area.length().max(1e-12))
      const incidence = dot(face, sun)
      const horizon = smoothstep(-0.008, 0.084, incidence)
      illumination = light.mul(mix(float(1), horizon, near.mul(smoothstep(-0.18, 0.04, n.y))))
      const far = smoothstep(240, 2400, view).oneMinus()
      const breakup = texture(noise, p.xz.mul(0.129).add(p.y.mul(0.027)))
      const macro = texture(noise, p.xz.mul(0.0059).add(p.y.mul(0.0021)))
      const split = breakup.r.mul(0.7).add(macro.r.mul(0.3))
      const station = vec2(p.x, p.z.negate())
      const uv = station.add(macro.gb.sub(0.5).mul(0.133))
      const fine = p.div(mesa ? 0.83 : 2)
      // The low-frequency field carries fracture lines across a distant
      // ridge. It is a warped detail octave, not another geological layer.
      const fault = texture(noise, p.xz.mul(0.00079).add(p.y.mul(0.00023)))
      const strata = p.mul(vec3(0.014, 0.021, 0.014)).add(fault.rgb.sub(0.5).mul(0.063))
      const mid = bedrock(layers, strata, n)
      // Form the derivatives before diverging. At range the parent field
      // already supplies the broad deposits and the lava chart carries
      // exposed rock. Fade out the metre-scale charts together.
      const fineDx = dFdx(fine).toVar(),
        fineDy = dFdy(fine).toVar()
      const footprint = (v: V2): [V2, V2] => [dFdx(v).toVar(), dFdy(v).toVar()]
      const local = footprint(uv),
        capUV = footprint(station)
      const bare = deposit.oneMinus().mul(growth.oneMinus()).mul(snow.oneMinus())
      const detailWeight = smoothstep(110, 310, view).oneMinus()
      const shade = mix(vec3(1), mid.tone, bare).toVar()
      const bumps = mid.gradient.mul(bare).toVar()
      const relief = mix(float(0.8), mid.roughness, bare).toVar()
      const cavity = mix(float(0.94), mid.ao, bare).toVar()
      const blend = split.toVar()
      If(detailWeight.greaterThan(0), () => {
        const rock = bedrock(layers, fine, n, [fineDx, fineDy])
        const surface = soil(layers, layers.ground, uv, local, blend)
        const mat = soil(layers, layers.growth, uv, local, blend)
        const cap = soil(layers, mesa ? 'clay' : 'snow', station, capUV)
        const boundary = (mask: Scalar, h: Scalar) =>
          mask.add(mask.mul(mask.oneMinus()).mul(h).mul(1.53)).saturate()
        const cliff = mixLayer(mid, rock, near.mul(0.76).add(0.17))
        let ground = mixLayer(cliff, surface, boundary(deposit, surface.height.sub(rock.height)))
        ground = mixLayer(ground, mat, boundary(growth, mat.height.sub(ground.height)))
        ground = mixLayer(ground, cap, boundary(snow, cap.height.sub(ground.height)))
        shade.assign(mix(shade, ground.tone, detailWeight))
        bumps.assign(mix(bumps, ground.gradient, detailWeight))
        relief.assign(mix(relief, ground.roughness, detailWeight))
        cavity.assign(mix(cavity, ground.ao, detailWeight))
      })
      const textureWeight = near.mul(0.46).add(far.mul(0.36)).add(0.15)
      const detail = mix(vec3(1), shade, textureWeight)
      const middle = far.mul(near.mul(-0.57).add(1))
      const bands = mix(
        vec3(1),
        mid.tone,
        bare
          .mul(near.oneMinus())
          .mul(0.16)
          .add(middle.mul(mesa ? 0.56 : 0.36)),
      )
      diffuse = pigment.mul(detail).mul(bands)
      if (mesa) {
        // Fine terrestrial detail averages out a few tens of metres from
        // the camera. Keep the larger deflation patches and lag deposits.
        const lagUV = station.mul(0.123).add(fault.gb.mul(1.5))
        const lag = soil(layers, 'gravel', lagUV, footprint(lagUV), blend)
        const outwash = far.mul(deposit).mul(growth.mul(0.44).add(0.51))
        diffuse = diffuse.mul(mix(vec3(1), lag.tone, outwash))
        bumps.addAssign(lag.gradient.mul(outwash).mul(0.93))
      }
      rough = relief
      occlusion = mix(float(1), cavity, near.mul(0.68).add(0.24))
      grad = slope
        .mul(near.mul(-0.42).add(0.92))
        .add(bumps.mul(near.mul(0.77).add(0.47)))
        .add(mid.gradient.mul(middle).mul(0.65))
    }
    const normal = normalize(n.add(grad.sub(n.mul(dot(n, grad)))))
    const damp = wet.mul(snow.oneMinus()).mul(growth.mul(-0.8).add(1))
    const soaked = smoothstep(0.55, 1, damp)
    const film = soaked
      .mul(0.62)
      .add(damp.mul(0.105))
      .add(0.062)
      .mul(occlusion)
      .mul(growth.mul(-0.63).add(1))
    const scatter = mix(rough.mul(0.54).add(0.41), rough.mul(0.68), soaked)
    return daylight.illuminate({
      albedo: diffuse,
      normal,
      geometric: n,
      light: illumination,
      ground: fill,
      skyView: skyView ?? float(1),
      ao: occlusion.mul(contact.mul(0.48).add(0.52)),
      film,
      roughness: scatter.clamp(0.43, 1),
      diffuse: dot(normal, sun).saturate(),
    })
  })()
}
