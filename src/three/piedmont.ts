import * as T from 'three/webgpu'
import {
  attribute,
  cameraPosition,
  dot,
  exp2,
  float,
  mix,
  normalWorld,
  normalize,
  positionGeometry,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { World } from '../engine/world'
import type { Frame } from '../engine/time'
import type { PigmentNodes } from './pigments'
import { sandDiffuse, type SandSurface } from './sand-surface'
import { granite, sedimentScans } from './minerals'
import type { ScanLayers } from './scan-pack'
import { terrainLight } from './terrain-light'
import type { Daylight } from './daylight'
import { pathPaint } from './ranges'
import { pebbleContacts } from './pebbles'
import { localOcclusion } from './occlusion'
import { plane, strata, surfaceMaps } from './terrain-maps'
import cut from '../../assets/desert/black-cut.png?url'
import talus from '../../assets/tundra/talus.jpg?url'
import wall from '../../assets/tundra/wall.jpg?url'
import gravel from '../../assets/tundra/shingle.jpg?url'
import sand from '../../assets/desert/sand.jpg?url'
import clay from '../../assets/desert/clay.jpg?url'

type Scalar = T.Node<'float'>
type V2 = T.Node<'vec2'>
type V3 = T.Node<'vec3'>

// Rotate an independent projection and transform its slopes back before
// blending. Coordinates, phase and transition fields stay fixed in metres.
function brokenTile(map: T.Texture, uv: V2, blend: Scalar) {
  const a = texture(map, uv)
  const b = texture(
    map,
    vec2(uv.x.mul(0.8).add(uv.y.mul(0.6)), uv.y.mul(0.8).sub(uv.x.mul(0.6)))
      .mul(1.183)
      .add(vec2(0.37, 0.19)),
  )
  const x = b.r.sub(0.5),
    y = b.g.sub(0.5)
  const rotated = vec2(x.mul(0.8).sub(y.mul(0.6)), x.mul(0.6).add(y.mul(0.8)))
  const slope = mix(a.rg.sub(0.5), rotated, blend)
  return { gradient: vec3(slope.x, 0, slope.y.negate()), value: mix(a.b, b.b, blend) }
}

export function piedmont(
  world: World,
  noise: T.Texture,
  p: V3,
  ray: V3,
  sun: V3,
  irradiance: Scalar,
  palette: PigmentNodes,
  transport: SandSurface,
  outdoor: Daylight,
  scans?: ScanLayers,
  traced = false,
) {
  const site = world.terrain.elevation!
  const maps = surfaceMaps({ cut, talus, wall, gravel, sand, clay }, site.biome)
  const m = maps.maps
  const contacts = localOcclusion(
    site.focus ?? [0, 0],
    p,
    undefined,
    site.dunes!.heading,
    !!world.rocks?.length,
  )
  const gravelAO = pebbleContacts()
  const center = uniform(gravelAO.center)
  const path = site.trail && pathPaint(site.trail, p)
  const bedding = uniform(new T.Vector3()),
    mineral = uniform(0)
  const contrast = uniform(0),
    varnish = uniform(0),
    cracks = uniform(0)
  const field = (uv: V2) => texture(noise, uv)
  const survey = site.piedmont?.inset ? new T.DataTexture(null, 1, 1) : undefined
  const sunField = survey ? terrainLight(survey, world.render.passes?.shadows !== false) : undefined
  const strength = uniform(1),
    vertical = uniform(1)
  if (survey) {
    survey.generateMipmaps = true
    survey.anisotropy = 2
    survey.magFilter = T.LinearFilter
    survey.minFilter = T.LinearMipmapLinearFilter
  }
  const distance = positionWorld.sub(cameraPosition).length()
  const district = field(p.xz.add(p.y.mul(vec2(0.13, -0.21))).mul(0.000147))
  const patch = field(p.xz.mul(0.00147).add(district.r.mul(0.15)))
  const bars = field(p.xz.mul(vec2(0.0062, 0.0151)).add(patch.r.mul(0.33)))
  const detail = field(p.xz.mul(0.071))
  const base = district.r.mul(0.5).add(patch.r.mul(0.31)).add(bars.r.mul(0.19))
  const near = smoothstep(16, 88, distance).oneMinus()
  const middle = smoothstep(48, 246, distance).oneMinus()
  // A tilted bedding coordinate through walls and detached slabs. Sampling
  // the geological sequence once along this coordinate avoids regular bands.
  const phase = dot(p, bedding).add(district.r.mul(1.72)).add(patch.r.mul(0.13))
  const mineralNoise = field(vec2(phase.mul(0.073), district.r.mul(0.269)))
  const rusty = smoothstep(0.29, 0.72, mineralNoise.r.add(patch.r.sub(0.5).mul(0.28)))
  const oxide = world.terrain.strata ? mix(palette.oxide, palette.tuff, rusty) : palette.rock
  function ground(boulder: boolean) {
    let n: V3 = normalWorld
    let bend: Scalar = float(0),
      broken: Scalar = float(0)
    let sunReach: Scalar = float(1),
      open: Scalar = float(1),
      returned: Scalar | undefined
    if (survey && sunField && !boulder) {
      const uv = attribute('surveyUV', 'vec2')
      const record = texture(survey, uv).bias(float(-0.33))
      const radius = uv.sub(0.5).abs()
      const blend = smoothstep(0.43, 0.5, radius.x.max(radius.y)).oneMinus().mul(strength)
      const xz = record.rg.sub(128 / 255).mul(255 / 127)
      const y = dot(xz, xz).oneMinus().max(0.001).sqrt()
      const measured = normalize(vec3(xz.x.mul(vertical), y, xz.y.mul(vertical)))
      // At ground level follow the actual triangles. Across the valley,
      // resolve the steep faces that no longer fit the triangle budget.
      const reach = smoothstep(16, 265, distance).mul(0.86).mul(blend)
      n = normalize(mix(normalWorld, measured, reach))
      const transfer = texture(sunField.map, uv).bias(float(-0.25))
      if (!traced) sunReach = mix(float(1), transfer.r, reach)
      open = mix(float(1), transfer.g, blend)
      returned = mix(n.y.oneMinus().mul(0.5).mul(sun.y).mul(irradiance), transfer.b.mul(0.25), reach)
      bend = record.b
        .sub(128 / 255)
        .mul(255 / 127)
        .mul(blend)
      broken = record.a.mul(blend)
    }
    const square = n.mul(n),
      axes = square.mul(square)
    const projection = axes.div(dot(axes, vec3(1)).max(0.0001))
    const hollow = boulder ? float(0) : attribute('shelter', 'float').max(0)
    const seam = strata(
      m.wall,
      p.mul(vec3(0.08, 0.117, 0.08)).add(vec3(patch.r, district.r, bars.r).mul(0.125)),
      projection,
    )
    const facet = strata(m.wall, p.mul(0.52), projection)
    // Two differently oriented samples of a measured 1 m high-pass field
    // supply sub-grid rock relief. Fade by the underlying slope so they
    // cannot print valleys onto the dry lake. No effect on contact heights.
    const uvRock = p.xz
      .sub(vec2(2951.5, -2188.5))
      .mul(vec2(1 / 1024, -1 / 1024))
      .add(0.5)
    const ledge = texture(m.cut, uvRock)
    const chipsSample = texture(
      m.cut,
      vec2(uvRock.x.mul(0.6).sub(uvRock.y.mul(0.8)), uvRock.x.mul(0.8).add(uvRock.y.mul(0.6)))
        .mul(2.71)
        .add(0.163),
    )
    const fine = chipsSample.rg.sub(128 / 255)
    const residual = ledge.rg
      .sub(128 / 255)
      .add(vec2(fine.x.mul(0.6).sub(fine.y.mul(0.8)), fine.x.mul(0.8).add(fine.y.mul(0.6))).mul(0.5))
    const rockFace = smoothstep(0.013, 0.18, n.y.oneMinus())
    const relief = boulder ? float(0) : rockFace.mul(0.61).add(0.13).add(broken.mul(0.23))
    const ridgeTone = ledge.b
      .sub(128 / 255)
      .add(chipsSample.b.sub(128 / 255).mul(0.7))
      .mul(relief)
    const stoneTone = seam.value
      .sub(0.465)
      .mul(middle.mul(0.79).add(0.21))
      .mul(1.26)
      .add(ridgeTone.mul(0.54))
      .add(facet.value.sub(0.465).mul(near).mul(1.53))
      .add(base.sub(0.5).mul(0.82))
      .sub(bend.mul(0.2))
      .add(1)
      .clamp(0.34, 1.73)
    const stain = smoothstep(0.27, 0.67, patch.r.add(broken.mul(0.19)).add(n.y.mul(0.12))).mul(varnish)
    const strataTint = mix(palette.rock, oxide, mineral.mul(0.74))
    let rock = mix(strataTint, strataTint.mul(vec3(0.42, 0.45, 0.53)), stain).mul(
      stoneTone.mul(stoneTone),
    )
    let stoneSlope = seam.gradient
      .mul(middle.mul(0.8).add(0.2))
      .mul(boulder ? 0.22 : 0.4)
      .add(vec3(residual.x, 0, residual.y).mul(relief).mul(0.81))
      .add(facet.gradient.mul(near).mul(0.68))
    if (scans) {
      const weathered = granite(scans, p, n, near.mul(attribute('substrate', 'vec4').x))
      rock = rock.mul(weathered.value.sub(0.41).mul(near).mul(1.53).add(1))
      stoneSlope = stoneSlope.add(weathered.gradient.mul(near).mul(0.9))
    }
    const wake = contacts.wake
    let ao: Scalar = float(1),
      floor: V3 = mix(palette.high, palette.sand, 0.32)
    let tint = rock,
      gradient = stoneSlope
    let sandiness: Scalar = float(0),
      polish = stain,
      visibility: Scalar = float(1)
    let scatter: V3 = vec3(0)
    let measuredRoughness: Scalar | undefined
    if (boulder) {
      ao = smoothstep(-0.14, 0.26, positionGeometry.y).mul(0.72).add(0.28)
      tint = rock.mul(1.21)
      if (wake?.clearance) {
        const skirt = smoothstep(
          -0.056,
          0.079,
          wake.clearance.sub(wake.amount.mul(0.088)).add(detail.r.sub(0.5).mul(0.136)),
        )
          .oneMinus()
          .mul(wake.interior)
          .mul(smoothstep(-0.17, 0.6, n.y))
          .mul(transport.deposition)
        tint = mix(tint, palette.high.mul(0.61), skirt)
        gradient = mix(gradient, vec3(wake.slope.x, 0, wake.slope.y), skirt)
      }
    } else {
      const uv = vec2(p.x, p.z.negate()).mul(0.5).add(vec2(bars.r, patch.r).mul(0.32))
      const split = smoothstep(0.39, 0.6, bars.r.mul(0.56).add(detail.r.mul(0.44)))
      const pellicle = scans
        ? sedimentScans(
            scans,
            uv,
            ray,
            sun,
            smoothstep(3.5, 9, distance).oneMinus(),
            split,
            attribute('substrate', 'vec4').saturate(),
          )
        : undefined
      const crust: { gradient: V3; value: Scalar } = brokenTile(m.clay, uv, split)
      if (pellicle) {
        crust.gradient = crust.gradient.add(pellicle.clay.gradient.mul(0.28))
        crust.value = crust.value.add(pellicle.clay.value.sub(0.467).mul(0.32))
      }
      const chips = pellicle?.gravel ?? brokenTile(m.gravel, uv.mul(1.14), split.oneMinus())
      const scree = plane(m.talus, p.mul(0.068).add(vec3(patch.r, 0, bars.r).mul(0.26)))
      const grit = pellicle?.sand ?? plane(m.sand, p.mul(0.51))
      const wear = path ? smoothstep(0.51, 0.85, path.mask.add(detail.r.sub(0.5).mul(0.36))) : float(0)
      const shift = bars.r.sub(0.5).mul(0.53).add(detail.r.sub(0.5).mul(0.43))
      const stoneHeight = seam.value
        .sub(0.465)
        .mul(middle)
        .add(shift.mul(0.27))
        .add(broken.mul(0.31))
        .sub(bend.mul(0.18))
      const clastHeight = chips.value.sub(0.466).mul(1.24).add(scree.value.sub(0.466)).add(shift)
      const mud = crust.value.sub(0.468).mul(cracks)
      const duneHeight = grit.value
        .sub(0.468)
        .sub(shift.mul(0.67))
        .add(wake?.amount.mul(0.27) ?? 0)
      const reliefWeight = vec4(
        stoneHeight,
        clastHeight,
        duneHeight,
        mud.sub(detail.r.sub(0.5).mul(0.52)),
      )
      // MSAA can evaluate the pixel centre just outside a covered sliver.
      // Extrapolating a negative weight across the survey edge would turn
      // the height normalization into bright holes along the far shore.
      const cover = attribute('substrate', 'vec4').saturate()
      const outside = dot(cover, vec4(1)).saturate().oneMinus()
      const cliff = smoothstep(0.068, 0.41, n.y.oneMinus())
      const fallback = vec4(
        cliff,
        cliff.oneMinus().mul(0.54),
        cliff.oneMinus().mul(0.22),
        cliff.oneMinus().mul(0.24),
      )
      // Positive multiplicative height blend preserves absent layers. A
      // bounded exponent keeps the denominator positive even in a deep cut.
      const raised = cover
        .add(fallback.mul(outside))
        .mul(exp2(reliefWeight.clamp(-0.67, 0.67).mul(contrast).mul(9.5)))
      const weights = raised.div(dot(raised, vec4(1)).max(0.0001))
      transport.setSubstrate(weights)
      const wind = transport.ground(weights.z, wear, wake)
      const gravelTone = chips.value
        .sub(0.467)
        .mul(2.43)
        .add(scree.value.sub(0.466).mul(1.6))
        .add(base.sub(0.5).mul(0.79))
        .add(1)
        .clamp(0.29, 1.84)
      const rubble = mix(palette.high, palette.rock, smoothstep(0.41, 0.76, bars.r).mul(0.58))
        .mul(ridgeTone.mul(0.8).add(1))
        .mul(gravelTone.mul(gravelTone))
      const dust = palette.sand
        .mul(grit.value.sub(0.468).mul(1.64).add(1))
        .mul(wind.pale.mul(0.19).add(1))
        .mul(wind.gain)
      const dryTone = mud.mul(2.2).add(base.sub(0.5).mul(0.76)).add(1).clamp(0.21, 1.49)
      const earth = palette.earth.mul(dryTone.mul(dryTone))
      let albedo = rock
        .mul(weights.x)
        .add(rubble.mul(weights.y))
        .add(dust.mul(weights.z))
        .add(earth.mul(weights.w))
      if (pellicle) {
        const mineral = mix(pellicle.gravel.color.mul(1.13), rubble, 0.28)
          .mul(scree.value.sub(0.466).mul(middle).mul(1.34).add(1))
          .mul(base.sub(0.5).mul(0.81).add(1))
        const powder = mix(pellicle.sand.color.mul(1.3).mul(wind.gain), dust, 0.62)
        const mudstone = mix(
          earth,
          mix(palette.earth.mul(0.81), pellicle.clay.color.mul(1.37), cracks.saturate()).mul(dryTone),
          0.52,
        )
        albedo = rock
          .mul(weights.x)
          .add(mineral.mul(weights.y))
          .add(powder.mul(weights.z))
          .add(mudstone.mul(weights.w))
        measuredRoughness = dot(
          weights,
          vec4(
            stain.mul(-0.22).add(0.8),
            pellicle.gravel.roughness,
            pellicle.sand.roughness,
            pellicle.clay.roughness,
          ),
        )
      }
      const imprint = texture(gravelAO.map, p.xz.sub(center).div(gravelAO.span).add(0.5)).r.mul(
        smoothstep(4.8, 7.4, distance).oneMinus(),
      )
      ao = imprint.mul(0.94).max(contacts.ao.mul(0.87)).oneMinus().mul(bend.max(0).mul(-0.22).add(1))
      if (pellicle) {
        const microAO = dot(
          weights,
          vec4(
            1,
            pellicle.gravel.ao,
            pellicle.sand.ao,
            mix(float(1), pellicle.clay.ao, cracks.saturate()),
          ),
        )
        ao = ao.mul(microAO.mul(0.89).add(0.11))
      }
      tint = mix(albedo, palette.earth.mul(0.71), wear.mul(0.58))
      floor = mix(floor, palette.rock, weights.x.mul(0.52))
      gradient = stoneSlope
        .mul(weights.x)
        .add(
          chips.gradient
            .mul(pellicle ? 0.7 : 0.91)
            .add(scree.gradient.mul(pellicle ? 0.96 : 0.56))
            .add(vec3(residual.x, 0, residual.y).mul(relief).mul(0.68))
            .mul(weights.y),
        )
        .add(grit.gradient.mul(weights.z).mul(0.47))
        .add(crust.gradient.mul(cracks).mul(0.97).mul(weights.w))
        .mul(wear.mul(-0.56).add(1))
        .add(wind.gradient)
      sandiness = weights.z
      polish = stain.mul(weights.x.add(weights.y.mul(0.38)))
      visibility = wind.visibility
      if (pellicle)
        visibility = visibility.mul(
          dot(
            weights,
            vec4(
              1,
              pellicle.gravel.shade,
              pellicle.sand.shade,
              mix(float(1), pellicle.clay.shade, cracks.saturate()),
            ),
          ),
        )
      scatter = wind.scattering.mul(irradiance)
    }
    const surface = normalize(n.add(gradient.sub(n.mul(dot(n, gradient)))))
    const diffuse = dot(surface, sun).saturate()
    const grains = mix(diffuse, sandDiffuse(surface, ray, sun).mul(1.09), sandiness)
    const skyView = open.mul(hollow.mul(-0.27).add(1))
    return outdoor.illuminate({
      albedo: tint,
      normal: surface,
      geometric: n,
      roughness: measuredRoughness ?? polish.mul(-0.23).add(0.79),
      diffuse: grains,
      light: irradiance.mul(visibility).mul(sunReach),
      skyView,
      ground: floor,
      ao,
      returned,
      glints: scatter.mul(sunReach),
    })
  }
  return {
    ground,
    ready: maps.ready,
    setGravel: gravelAO.set,
    relight: sunField?.render,
    setContacts(data: Parameters<typeof contacts.set>[0]) {
      contacts.set(data)
      const field = data.terrain.reliefDetail
      if (survey && field && survey.image.data !== field.texels) {
        sunField?.install(field)
        survey.image.data = field.texels
        survey.image.width = survey.image.height = field.side
        survey.needsUpdate = true
        strength.value = field.gain
        vertical.value = field.scale
      }
    },
    dispose() {
      path?.dispose()
      contacts.dispose()
      gravelAO.map.dispose()
      sunField?.dispose()
      survey?.dispose()
      maps.dispose()
    },
    update(frame: Frame) {
      const layers = frame.strata
      if (layers) {
        const a = (layers.heading * Math.PI) / 180,
          dip = Math.tan((layers.dip * Math.PI) / 180)
        bedding.value.set(-Math.sin(a) * dip, 1, Math.cos(a) * dip).divideScalar(layers.period)
        mineral.value = layers.strength
      }
      const settings = frame.piedmont!
      contrast.value = settings.contrast
      varnish.value = settings.varnish
      cracks.value = settings.cracks
    },
  }
}
