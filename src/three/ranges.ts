import * as T from 'three/webgpu'
import {
  attribute,
  cameraPosition,
  color,
  dot,
  float,
  fwidth,
  mix,
  normalWorld,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl'
import type { World } from '../engine/world'
import { trailField, type Trail } from '../engine/trail'
import { plane, strata, type surfaces } from './terrain-maps'
import type { PigmentNodes } from './pigments'

type Scalar = T.Node<'float'>
type V3 = T.Node<'vec3'>
type V2 = T.Node<'vec2'>

export function pathPaint(trail: Trail, p: V3) {
  const { data, center, span, size } = trailField(trail).raster()
  const map = new T.DataTexture(data, size, size, T.RedFormat, T.UnsignedByteType)
  map.generateMipmaps = true
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.needsUpdate = true
  const uv = p.xz.sub(vec2(...center)).div(span)
  // Fade at the actual texture edge. At very oblique angles the last
  // mip is the field mean, even when the UV itself is outside the trail.
  const edge = smoothstep(0.49, 0.5, uv.x.abs().max(uv.y.abs())).oneMinus()
  return { mask: texture(map, uv.add(0.5)).r.mul(edge), dispose: () => map.dispose() }
}

type Ground = {
  world: World
  boulder: boolean
  p: V3
  ray: V3
  sun: V3
  irradiance: Scalar
  maps: ReturnType<typeof surfaces>
  noise: T.Texture
  palette: PigmentNodes
  bedding: V3
  mineralAmount: Scalar
  cover: Scalar
  wetness: Scalar
  snowLine: Scalar
  snowDrift: Scalar
  ao: Scalar
  trail?: Scalar
}

// Only the rock face uses triplanar texture projection. Turf, sand and the
// worn floor are deposited on slopes shallow enough for one sample each.
// All gradients are combined before projecting onto the geometric tangent.
export function rangeGround({
  world,
  boulder,
  p,
  ray,
  sun,
  irradiance,
  maps,
  noise,
  palette,
  bedding,
  mineralAmount,
  cover,
  wetness,
  snowLine,
  snowDrift,
  ao,
  trail,
}: Ground) {
  const t = world.terrain,
    e = world.environment
  const desert = t.elevation?.biome === 'sandstone'
  const field = (q: V2) => texture(noise, q)
  const n = normalWorld
  const square = n.mul(n)
  const axes = square.mul(square)
  const weights = axes.div(dot(axes, vec3(1)).max(0.0001))
  const shelter = boulder ? float(0) : attribute('shelter', 'float')
  const hollow = shelter.max(0)
  const q = p.xz.add(vec2(p.y.mul(0.09), p.y.mul(-0.17)))
  const district = field(q.mul(0.00038))
  const patch = field(q.mul(0.0039).add(district.r.mul(0.27)))
  const detail = field(q.mul(0.043))
  const warp = vec3(patch.r, district.r, detail.r).sub(0.5)
  const striation = p
    .mul(vec3(0.0069, 0.0053, 0.0069))
    .add(
      vec3(district.r, patch.r, district.r)
        .sub(0.5)
        .mul(vec3(0.29, 0.049, 0.37)),
    )
    .add(vec3(p.y.mul(0.00048), 0, p.y.mul(-0.00061)))
  // The short rock tile contains coherent sedimentary layers. Attenuate
  // the entire tile (including its mean colour) before pairs of strata
  // become a regular screen-space grid. Keep the large joints at range.
  const near = smoothstep(19, 98, positionWorld.sub(cameraPosition).length()).oneMinus()
  const rock = strata(maps.fluting!, striation, weights)
  const flakes = strata(maps.stone, p.mul(0.31).add(warp.mul(0.14)), weights)
  const middle = plane(maps.lava, p.mul(desert ? 0.006 : 0.014).add(warp.mul(0.093)))
  const fine = boulder ? flakes : plane(maps.lichen, p.mul(0.43))
  const grit = plane(maps.sediment, p.mul(0.41))
  const rockValue = rock.value.sub(0.465)
  const clumps = middle.value.sub(0.465)
  const aggregate = patch.r.mul(0.34).add(district.r.mul(0.46)).add(detail.r.mul(0.2))
  const colour = smoothstep(0.29, 0.69, aggregate.add(clumps.mul(0.27)))
  const trailBase = !boulder && trail ? trail : float(0)
  const wear = smoothstep(
    0.53,
    0.8,
    trailBase
      .add(detail.r.sub(0.5).mul(0.28))
      .add(patch.r.sub(0.5).mul(0.16))
      .add(grit.value.sub(0.465).mul(0.24)),
  )
  const contact = boulder
    ? smoothstep(-0.009, 0.38, positionGeometry.y).mul(0.54).add(0.46)
    : ao.mul(-0.78).add(1)
  const sheet = p.y.mul(0.243).add(district.r.mul(6.9)).add(patch.r.mul(1.41))
  const bed = t.strata
    ? dot(p, bedding)
        .add(district.r.mul(0.92))
        .add(patch.r.mul(0.19))
        .add(rockValue.mul(0.33))
        .mul(2 * Math.PI)
    : sheet
  const fade = smoothstep(0.4, 2.84, fwidth(bed)).oneMinus()
  const vein = bed.sin().mul(fade)
  const tint = t.strata
    ? mix(
        palette.rock,
        mix(
          palette.oxide,
          palette.tuff,
          smoothstep(-0.3, 0.27, vein.mul(0.078).add(aggregate.sub(0.49)).add(rockValue.mul(0.32))),
        ),
        mineralAmount,
      )
    : palette.rock
  // Project grooves along the wall rather than over the top of the
  // mountain. High-frequency joint detail follows the same vertical axis.
  const wallUV = p.xz.add(vec2(p.y.mul(0.031), p.y.mul(-0.087)))
  const fissures = field(wallUV.mul(0.0027).add(district.r.mul(0.19)))
  const joint = field(wallUV.mul(0.017).add(fissures.r.mul(0.143)))
  const bands = fissures.r.sub(0.5).mul(0.68).add(joint.r.sub(0.5).mul(0.52))
  const cliff = tint.mul(vein.mul(desert ? 0.033 : 0.085).add(1))
  // Rocky crests shed grass before sheltered slopes. Keep a broad,
  // continuous transition from ground colour to the exposed rock.
  const inclination = n.y
    .add(aggregate.sub(0.5).mul(0.28))
    .add(clumps.mul(0.19))
    .add(rockValue.mul(0.126))
  const green = smoothstep(
    0.707,
    0.887,
    inclination
      .add(cover.sub(0.79).mul(0.39))
      .add(shelter.mul(0.11))
      .sub(boulder ? 0.17 : 0),
  ).mul(cover.mul(3).saturate())
  const bank = smoothstep(0.756, 0.953, inclination.add(shelter.mul(0.051)))
  const loose = desert ? (boulder ? float(0) : bank) : green
  const bedTint = mix(palette.rock.mul(0.73), palette.high.mul(0.81), colour)
  const turf = mix(color('#344225'), palette.high, colour)
    .mul(shelter.mul(-0.23).add(0.94))
    .mul(aggregate.mul(0.47).add(0.77))
  const deposit = t.elevation?.dunes ? palette.sand : palette.high
  const sand = mix(deposit.rgb.mul(vec3(0.74, 0.65, 0.62)), deposit.mul(1.03), colour)
  let tintGround = mix(cliff, desert ? sand : turf, loose)
  const fragments = grit.value.sub(0.465)
  const land = fine.value.sub(0.465)
  let powder = land
    .mul(desert ? 1.85 : 1.51)
    .add(clumps.mul(desert ? 0.18 : 0.93))
    .add(detail.r.sub(0.5).mul(desert ? 0.18 : 0.29))
    .add(1)
  let soft = fine.gradient.mul(desert ? 0.72 : 1.61).add(middle.gradient.mul(desert ? 0.15 : 0.77))
  if (!boulder && desert) {
    // Wind-aligned waves. Filter the phase before applying the sinusoid
    // so the ripples disappear as their projected wavelength approaches 2 px.
    const a = ((t.elevation?.dunes?.heading ?? 0) * Math.PI) / 180
    const wind = vec2(Math.sin(a), -Math.cos(a))
    const bend = field(p.xz.mul(0.097))
    const phase = dot(p.xz, wind)
      .mul(31.4)
      .add(detail.r.mul(32))
      .add(bend.r.mul(12.1))
      .add(patch.r.mul(26))
    const gain = smoothstep(0.61, 2.83, fwidth(phase))
      .oneMinus()
      .mul(smoothstep(0.17, 0.65, detail.r))
      .mul(wear.oneMinus())
    const curl = phase.sin().mul(gain)
    const slope = wind.mul(curl.mul(0.091))
    soft = soft.add(vec3(slope.x, 0, slope.y))
    powder = powder.add(curl.mul(0.036)).add(bend.g.sub(0.5).mul(0.088))
    tintGround = mix(tintGround, bedTint, green.mul(0.23))
  }
  const streak = flakes.value
    .sub(0.465)
    .mul(desert ? 1.19 : 1.51)
    .mul(near)
  const hard = rockValue
    .mul(1.1)
    .add(streak)
    .add(detail.r.sub(0.5).mul(0.37))
    .add(patch.r.sub(0.5).mul(0.33))
    .add(bands)
    .add(0.99)
  let tone = mix(hard, powder, loose)
  const chisel = vec3(fissures.g.sub(0.5), rockValue, fissures.b.sub(0.5)).mul(desert ? 0.79 : 0.58)
  let gradient = mix(
    rock.gradient
      .mul(boulder ? 0.51 : 1.79)
      .add(chisel.mul(0.64))
      .add(flakes.gradient.mul(near.mul(1.68))),
    soft,
    loose,
  )
  if (!boulder && trail) {
    const exposed = desert
      ? deposit.rgb.mul(vec3(0.74, 0.64, 0.59))
      : mix(color('#634e3d'), palette.rock, colour)
    tintGround = mix(tintGround, exposed, wear)
    tone = mix(tone, fragments.mul(1.77).add(detail.r.sub(0.5).mul(0.21)).add(0.97), wear)
    gradient = mix(gradient, grit.gradient.mul(1.48), wear)
  }
  const snow = smoothstep(
    -53,
    76,
    p.y
      .sub(snowLine)
      .add(n.y.sub(0.73).mul(216))
      .add(aggregate.sub(0.5).mul(275))
      .add(shelter.mul(snowDrift).mul(142)),
  )
  tintGround = mix(tintGround, color('#c4d8e8'), snow)
  const contrast = mix(tone.clamp(0.24, 1.97), float(1), snow.mul(0.78))
  const wet = wetness.mul(loose.mul(-0.48).add(1))
  const pigment = tintGround
    .mul(contrast.mul(contrast))
    .mul(contact)
    .mul(wet.mul(-0.41).add(1))
    .mul(boulder ? (desert ? 1.42 : 1.25) : 1)
  const surface = normalize(n.add(gradient.sub(n.mul(dot(n, gradient)))))
  const light = color(e.sun).mul(irradiance)
  const sky = color(e.zenith)
  const lift = color(e.horizon)
  const visibility = n.y.mul(0.36).add(0.61).mul(hollow.mul(-0.38).add(1))
  const diffuse = dot(surface, sun).saturate()
  const ambient = sky
    .mul(desert ? 1.54 : 0.85)
    .add(lift.mul(desert ? 0.16 : 0.21))
    .mul(visibility)
  const sunlit = light.mul(diffuse.mul(desert ? 2.65 : 3.14))
  const sheen = pow(dot(surface, ray.negate()).saturate().oneMinus(), 4).mul(0.23).add(0.021).mul(wet)
  const spec = pow(dot(surface, normalize(sun.sub(ray))).saturate(), 38)
  return pigment.mul(ambient.add(sunlit)).add(light.mul(spec.mul(1.24)).add(lift.mul(0.16)).mul(sheen))
}
