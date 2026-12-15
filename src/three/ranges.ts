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
import { sandDiffuse, type SandSurface } from './sand-surface'
import type { localOcclusion } from './occlusion'
import type { World } from '../engine/world'
import { trailField, type Trail } from '../engine/trail'
import { plane, strata, nearStrata, type surfaces } from './terrain-maps'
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

import { granite, scanPlane } from './minerals'
import { uplandSurface } from './uplands'

type Ground = {
  scans?: import('./scan-pack').ScanLayers
  outdoor?: import('./daylight').Daylight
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
  transport?: SandSurface
  wake?: ReturnType<typeof localOcclusion>['wake']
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
  transport,
  outdoor,
  scans,
  wake,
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
  const range = positionWorld.sub(cameraPosition).length()
  const near = smoothstep(19, 98, range).oneMinus()
  const valley = smoothstep(50, 310, range)
  const rock = strata(maps.fluting!, striation, weights)
  // Bend the aerial tile on the scale of a hillside. Moving its
  // coordinates with the 3 m noise field made the pattern fold over on
  // the desert floor. The independent G/B bands vary over about 21 m.
  const middle = plane(
    maps.lava,
    p
      .mul(desert ? 0.0211 : 0.031)
      .add(vec3(district.g, 0, district.b).sub(0.5).mul(0.091))
      .add(vec3(patch.r, 0, district.r).sub(0.5).mul(0.113)),
  )
  const grit = plane(maps.sediment, p.mul(0.41))
  const rockValue = rock.value.sub(0.465)
  const clumps = middle.value.sub(0.465)
  const aggregate = patch.r.mul(0.34).add(district.r.mul(0.46)).add(detail.r.mul(0.2))
  const colour = smoothstep(0.29, 0.69, aggregate.add(clumps.mul(0.42)))
  const trailBase = !boulder && trail ? trail : float(0)
  const wear = smoothstep(
    desert ? 0.57 : 0.56,
    desert ? 0.86 : 0.795,
    trailBase
      .add(detail.r.sub(0.5).mul(0.61))
      .add(detail.b.sub(0.5).mul(0.125))
      .add(patch.r.sub(0.5).mul(0.39))
      .add(grit.value.sub(0.465).mul(0.41)),
  )
  const contact = boulder
    ? smoothstep(-0.053, 0.35, positionGeometry.y).mul(0.61).add(0.54)
    : ao.mul(-0.64).add(1)
  const sheet = p.y.mul(0.243).add(district.r.mul(6.9)).add(patch.r.mul(1.41))
  const bed = t.strata
    ? dot(p, bedding)
        .add(district.r.mul(0.92))
        .add(patch.r.mul(0.19))
        .add(rockValue.mul(0.33))
        .mul(2 * Math.PI)
    : sheet
  const fade = smoothstep(0.4, 2.84, fwidth(bed)).oneMinus()
  // Follow the mineral stratum in metres. A noisy one-dimensional
  // transect varies widths and weathering instead of repeating equal bands.
  const layers = field(vec2(bed.mul(0.00247), district.r.mul(0.018).add(0.361)))
  const vein = layers.g.sub(0.5).mul(2.01).mul(fade)
  const tint = t.strata
    ? mix(
        palette.rock,
        mix(
          palette.oxide,
          palette.tuff,
          smoothstep(
            -0.3,
            0.27,
            vein
              .mul(desert ? 0.134 : 0.071)
              .add(aggregate.sub(0.49))
              .add(rockValue.mul(0.32)),
          ),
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
  const cliff = tint.mul(vein.mul(desert ? 0.12 : 0.119).add(1))
  // Rocky crests shed grass before sheltered slopes. Keep a broad,
  // continuous transition from ground colour to the exposed rock.
  const inclination = n.y
    .add(aggregate.sub(0.5).mul(0.28))
    .add(clumps.mul(0.38))
    .add(rockValue.mul(0.235))
    .add(detail.r.sub(0.5).mul(0.13))
  const green = smoothstep(
    0.762,
    0.901,
    inclination
      .add(cover.sub(0.79).mul(0.39))
      .add(shelter.mul(0.11))
      .sub(boulder ? 0.134 : 0),
  ).mul(cover.mul(3).saturate())
  const bank = smoothstep(0.702, 0.877, mix(n.y, inclination, 0.61).add(shelter.mul(0.062)))
  const loose = desert ? (boulder ? float(0) : bank) : green
  // The fine rock signal is multiplied by near and 1-loose. On a
  // boulder it also feeds the soft material, so it must always run.
  const coord = p.mul(0.31).add(warp.mul(0.14))
  const flakes = boulder
    ? strata(maps.stone, coord, weights)
    : nearStrata(maps.stone, coord, weights, near.greaterThan(0).and(loose.lessThan(1)))
  const fine = boulder ? flakes : plane(maps.lichen, p.mul(0.43))
  const bedTint = mix(palette.rock.mul(0.73), palette.high.mul(0.81), colour)
  // Sun-baked shoulders carry a shorter, straw-coloured sward. Basins
  // retain water, so they read as darker grass between the exposed spurs.
  const straw = smoothstep(
    0.498,
    0.714,
    aggregate.add(clumps.mul(0.27)).sub(shelter.mul(0.164)).add(vein.mul(0.026)),
  )
  const turf = mix(mix(color('#505239'), palette.high, colour), color('#bc9f61'), straw.mul(0.62))
    .mul(shelter.mul(-0.25).add(1))
    .mul(aggregate.mul(0.43).add(0.79))
  const deposit = t.elevation?.dunes ? palette.sand : palette.high
  const sand = mix(deposit.rgb.mul(vec3(0.705, 0.663, 0.65)), deposit.mul(1.046), colour)
  let tintGround = mix(cliff, desert ? sand : turf, loose)
  const fragments = grit.value.sub(0.465)
  const land = fine.value.sub(0.465)
  let powder = land
    .mul(desert ? 1.18 : 1.75)
    .add(clumps.mul(desert ? 0.37 : 1.52))
    .add(detail.r.sub(0.5).mul(desert ? 0.235 : 0.36))
    .add(1)
  let soft = fine.gradient.mul(desert ? 0.58 : 1.69).add(middle.gradient.mul(desert ? 0.18 : 0.89))
  const windSand =
    !boulder && desert && transport
      ? transport.ground(loose.mul(wetness.oneMinus()), wear, wake)
      : undefined
  if (windSand) {
    powder = powder.mul(windSand.gain)
    soft = soft.add(windSand.gradient)
    tintGround = mix(tintGround, deposit.mul(1.23), windSand.pale.saturate())
  } else if (!boulder && desert) {
    // Wind-aligned waves. Filter the phase before applying the sinusoid
    // so the ripples disappear as their projected wavelength approaches 2 px.
    const a = ((t.elevation?.dunes?.heading ?? 0) * Math.PI) / 180
    const wind = vec2(Math.sin(a), -Math.cos(a))
    // Crests can drift laterally. A weak harmonic sharpens the short
    // lee face. Filter it out a full octave before the fundamental.
    const bend = field(p.xz.mul(0.135))
    const phase = dot(p.xz, wind)
      .mul(32.4)
      .add(detail.r.mul(14.4))
      .add(bend.r.mul(1.9))
      .add(patch.r.mul(42))
    const change = fwidth(phase)
    const gain = smoothstep(0.71, 2.69, change)
      .oneMinus()
      .mul(smoothstep(0.18, 0.73, detail.r.add(patch.r.sub(0.51).mul(0.43))))
      .mul(wear.mul(-0.87).add(1))
    const wave = phase.sin()
    const curl = wave
      .add(
        phase
          .mul(2)
          .add(0.45)
          .sin()
          .mul(0.267)
          .mul(smoothstep(0.28, 1.32, change).oneMinus()),
      )
      .mul(gain)
    const slope = wind.mul(curl.mul(0.094))
    soft = soft.add(vec3(slope.x, 0, slope.y))
    powder = powder.add(curl.mul(0.023)).add(bend.g.sub(0.5).mul(0.048))
    tintGround = mix(tintGround, bedTint, green.mul(0.23))
  }
  const streak = flakes.value
    .sub(0.465)
    .mul(desert ? 1.19 : 1.51)
    .mul(near)
  const hard = rockValue
    .mul(desert ? 1.64 : 2.12)
    .add(streak)
    .add(detail.r.sub(0.5).mul(0.37))
    .add(patch.r.sub(0.5).mul(0.33))
    .add(bands.mul(0.93))
    .add(0.98)
  let tone = mix(hard, powder, loose)
  const chisel = vec3(fissures.g.sub(0.5), rockValue, fissures.b.sub(0.5)).mul(desert ? 0.61 : 0.58)
  let gradient = mix(
    rock.gradient
      .mul(boulder ? 0.82 : valley.mul(desert ? 0.95 : 1.17).add(desert ? 1.94 : 2.36))
      .add(chisel.mul(0.93))
      .add(flakes.gradient.mul(near.mul(2.01))),
    soft,
    loose,
  )
  if (!boulder) {
    // Wind removes sand from the exposed shoulders and leaves it below
    // the lip. Angular debris accumulates between the wall and the floor.
    // Use one precomputed slope map in two rotated frames. Never displace
    // the physical surface or the camera with this sub-texel detail.
    const apron = smoothstep(
      desert ? 0.109 : 0.039,
      desert ? 0.327 : 0.265,
      n.y.oneMinus().add(hollow.mul(0.34)).add(patch.r.sub(0.45).mul(0.28)).add(clumps.mul(0.16)),
    )
    const exposure = smoothstep(
      0.49,
      0.716,
      aggregate.add(clumps.mul(0.33)).add(rockValue.mul(0.24)).add(detail.r.sub(0.5).mul(0.26)),
    )
    const amount = apron
      .mul(desert ? 0.68 : 0.88)
      .add(exposure.mul(desert ? 0.31 : 0.42))
      .saturate()
      .mul(smoothstep(0.51, 0.87, n.y))
    const fan = plane(
      maps.talus!,
      p.mul(0.0165).add(vec3(patch.r, 0, district.r).mul(vec3(0.044, 0, 0.38))),
    )
    const pebbles = plane(
      maps.talus!,
      vec3(p.x.mul(0.6).add(p.z.mul(0.8)), 0, p.z.mul(0.6).sub(p.x.mul(0.8))).mul(0.096),
    )
    const dry = mix(float(desert ? 0.089 : 0.32), float(desert ? 1.05 : 1.14), amount)
    const first = fan.value.sub(0.466)
    const second = pebbles.value.sub(0.466)
    const grit = vec3(
      pebbles.gradient.x.mul(0.6).sub(pebbles.gradient.z.mul(0.8)),
      0,
      pebbles.gradient.z.mul(0.6).add(pebbles.gradient.x.mul(0.8)),
    )
    const far = smoothstep(16, 135, range)
    const deposit = amount.mul(far.mul(0.86).add(0.14))
    const difference = first.mul(deposit).add(second.mul(dry))
    tone = tone.add(difference.mul(desert ? 1.58 : 1.24))
    gradient = gradient.add(fan.gradient.mul(deposit.mul(1.75))).add(grit.mul(dry.mul(1.26)))
    const fleck = smoothstep(0.026, 0.17, difference.abs().add(first.abs().mul(0.28)))
    const ash = fleck.mul(amount).mul(desert ? 0.78 : 0.62)
    tintGround = mix(tintGround, palette.rock.mul(desert ? 0.71 : 1.34), ash)
  }
  if (!boulder && trail) {
    const exposed = desert
      ? deposit.rgb.mul(vec3(0.87, 0.78, 0.74))
      : mix(color('#826d52'), palette.rock, colour)
    tintGround = mix(tintGround, exposed, wear)
    const gritLevel = smoothstep(0.43, 0.78, detail.r.add(patch.r.sub(0.5).mul(0.67)))
    const pebbled = gritLevel.mul(desert ? 0.88 : 0.69).add(desert ? 0.42 : 1.39)
    const pathTint = fragments
      .mul(pebbled.mul(desert ? 1.18 : 1.21))
      .add(detail.r.sub(0.5).mul(0.28))
      .add(desert ? 1 : 0.99)
    tone = mix(tone, pathTint, wear)
    gradient = mix(
      gradient,
      grit.gradient.mul(pebbled.mul(desert ? 0.42 : 0.86)),
      wear.mul(desert ? 0.89 : 1),
    )
  }
  if (boulder && wake?.clearance && transport) {
    // A local scan measures vertical clearance to the same bed on both
    // sides of a tilted block. Continue the floor's world-space sand
    // projection over its foot. Dust clings higher in a sheltered wake.
    const line = wake.clearance
      .sub(detail.r.sub(0.5).mul(0.24))
      .sub(wake.amount.mul(0.11))
      .add(grit.value.sub(0.465).mul(0.26))
    const skirt = smoothstep(-0.081, 0.105, line)
      .oneMinus()
      .mul(smoothstep(-0.27, 0.53, n.y))
      .mul(wake.interior)
      .mul(transport.deposition)
    const dust = plane(maps.lichen, p.mul(0.43))
    tintGround = mix(tintGround, sand.mul(0.83), skirt)
    gradient = mix(gradient, dust.gradient.mul(0.58).add(wake.slope), skirt)
    tone = mix(tone, dust.value.sub(0.465).mul(1.18).add(1), skirt)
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
    .mul(boulder ? (desert ? 1.76 : 1.91) : 1)
  if (outdoor && (!desert || !transport))
    return uplandSurface({
      layers: scans,
      daylight: outdoor,
      p,
      noise,
      sun,
      light: irradiance,
      pigment,
      slope: gradient,
      fill: mix(palette.rock, palette.high, 0.39),
      growth: desert ? float(0) : loose.mul(wear.oneMinus()),
      snow,
      deposit: desert ? loose : wear.max(bank.mul(0.63)),
      wet,
      contact,
      skyView: hollow.mul(-0.38).add(1),
    })
  let coat = pigment,
    roughness = wet.mul(-0.2).add(0.78)
  let ambientVisibility = contact.mul(0.43).add(0.57)
  if (scans && desert && !boulder) {
    const stone = granite(scans, p, n, near.mul(loose.oneMinus()))
    const sand = scanPlane(scans, 'sand', vec2(p.x, p.z.negate()).mul(0.5).add(patch.rg.mul(0.16)))
    const gravel = scanPlane(scans, 'gravel', vec2(p.x, p.z.negate()).mul(0.5).add(detail.rg.mul(0.23)))
    const lag = smoothstep(0.04, 0.23, n.y.oneMinus().add(patch.r.sub(0.5).mul(0.38)))
    const rock = stone.value.sub(0.4).mul(1.34).add(1)
    const floor = mix(
      sand.color.mul(vec3(3.77, 8.1, 14.9)),
      gravel.color.mul(vec3(5.9, 13.3, 19.6)),
      lag,
    )
    coat = pigment.mul(mix(vec3(rock), floor, loose).mul(near.mul(0.53)).add(near.mul(-0.53).add(1)))
    gradient = gradient.add(
      mix(stone.gradient, mix(sand.gradient, gravel.gradient, lag), loose)
        .mul(near)
        .mul(0.64),
    )
    ambientVisibility = ambientVisibility.mul(
      mix(sand.ao, gravel.ao, lag).sub(1).mul(loose).mul(0.73).add(1),
    )
    roughness = mix(roughness, mix(sand.roughness, gravel.roughness, lag), loose.mul(0.85))
  }
  const surface = normalize(n.add(gradient.sub(n.mul(dot(n, gradient)))))
  const light = color(e.sun).mul(irradiance)
  const sky = color(e.zenith)
  const lift = color(e.horizon)
  const visibility = n.y.mul(0.36).add(0.61).mul(hollow.mul(-0.38).add(1))
  const diffuse = dot(surface, sun).saturate()
  // Dust bounced up by the valley floor warms the lower cliff faces.
  const bounce = color(e.sun)
    .mul(n.y.mul(-0.5).add(0.5))
    .mul(desert ? 0.185 : 0.119)
  const ambient = sky
    .mul(desert ? 2.19 : 1.52)
    .add(lift.mul(desert ? 0.126 : 0.259))
    .mul(visibility)
    .add(bounce)
  const reflection = windSand
    ? mix(diffuse, sandDiffuse(surface, ray, sun).mul(1.105), loose.mul(wear.oneMinus()))
    : diffuse
  if (outdoor)
    return outdoor.illuminate({
      albedo: coat,
      normal: surface,
      geometric: n,
      roughness,
      diffuse: reflection,
      light: windSand ? irradiance.mul(windSand.visibility) : irradiance,
      skyView: hollow.mul(-0.38).add(1),
      ground: mix(palette.rock, palette.sand, 0.49),
      ao: ambientVisibility,
      glints: windSand?.scattering.mul(irradiance),
    })
  const direct = light.mul(reflection.mul(desert ? 2.85 : 3.74))
  const sunlit = windSand ? direct.mul(windSand.visibility) : direct
  const fill = ambient.add(
    lift.mul(near.mul(desert ? loose.mul(0.047).add(0.032) : loose.mul(-0.036).add(0.187))),
  )
  const sheen = pow(dot(surface, ray.negate()).saturate().oneMinus(), 4).mul(0.23).add(0.021).mul(wet)
  const spec = pow(dot(surface, normalize(sun.sub(ray))).saturate(), 38)
  const lit = pigment.mul(fill.add(sunlit)).add(light.mul(spec.mul(1.24)).add(lift.mul(0.16)).mul(sheen))
  return windSand ? lit.add(windSand.scattering.mul(irradiance)) : lit
}
