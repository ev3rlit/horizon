import { compact } from './compact-alpine'
import { SurfaceMaterial } from './surface-buffer'
import { leafCurveDistance } from './alpine-herbs'
import { flowerThreshold } from '../../packages/engine/src/sward'
import { litterMaterial } from './grass-litter'
import { turfMaterial } from './turf-material'
import * as T from 'three/webgpu'
import {
  attribute,
  color,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  Fn,
  mix,
  normalize,
  positionGeometry,
  pow,
  varying,
  screenUV,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import slabs from '../../examples/studio/assets/tundra/lava.jpg?url'
import { surfaceMaps } from './surface-maps'
import { grassAtlas, patchSpan } from './grass-atlas'
import type { World } from '../../packages/engine/src/world'
import type { Frame } from '../../packages/engine/src/time'
import type { PigmentNodes } from './pigments'
type Scalar = T.Node<'float'>
type V2 = T.Node<'vec2'>
type V3 = T.Node<'vec3'>

export function grassMaterial(
  world: World,
  noise: T.Texture,
  p: V3,
  ray: V3,
  distance: Scalar,
  sun: V3,
  irradiance: Scalar,
  throughGrass: Scalar,
  visibility: Scalar,
  wind: V2,
  haze: Scalar,
  palette: PigmentNodes,
  compute?: T.WebGPURenderer,
) {
  const cover = uniform(0.9),
    line = uniform(0),
    strength = uniform(0)
  const height = uniform(0.195)
  const level = world.water?.level ?? -50000
  const eye = uniform(new T.Vector3())
  const reach = uniform(new T.Vector3(25, 139, 334))
  const sky = color(world.environment.zenith),
    horizon = color(world.environment.horizon)
  const light = color(world.environment.sun)
  const stands =
    world.terrain.elevation?.alpine?.turfDepth !== undefined &&
    world.render.passes?.grassStands !== false
  const atlas = stands ? undefined : grassAtlas()
  const rock = surfaceMaps({ slabs: world.render.passes?.compactAlpine ? compact.slabs : slabs })
  const exposure = uniform(1)
  const field = (q: V2) => texture(noise, q).level(float(0)).r
  // Same logic for the vertex scatter, the projected clump and the
  // subpixel canopy on the land. Changing cover cannot leave a green base.
  // The aerial rock scan supplies *slope*, never the tint of the grass.
  // Rotate the second projection to keep fractured bands from repeating.
  // The 31 cm low pass makes the same patch legible to a root and a pixel.
  function substrate(place: V2, wide: Scalar, colony: Scalar, surface: boolean) {
    if (world.render.passes?.grassSubstrate === false)
      return { exposed: float(0), layer: vec3(0.5, 0.5, 0.467) }
    const q = place.mul(vec2(1 / 80, -1 / 80))
    const a = q.add(wide.mul(0.21))
    const b = vec2(q.x.mul(0.42).add(q.y.mul(0.31)), q.y.mul(0.42).sub(q.x.mul(0.31)))
      .sub(colony.mul(0.046))
      .add(0.24)
    const t = (u: V2, l: number) => {
      const map = texture(rock.maps.slabs, u)
      const small = world.render.passes?.compactAlpine
      const mip = small ? l - 1 : l
      if (!surface) return map.level(float(mip)).rgb
      const footprint = u
        .dFdx()
        .length()
        .max(u.dFdy().length())
        .mul(small ? 512 : 1024)
      return map.level(footprint.max(1).log2().max(mip)).rgb
    }
    const left = t(a, 2),
      right = t(b, 1)
    const seam = smoothstep(0.37, 0.64, wide.mul(0.75).add(colony.mul(0.25)))
    const layer = mix(left, right, seam)
    const ragged = layer.b.sub(0.467).abs().mul(0.96).add(layer.rg.sub(0.5).length().mul(1.91))
    const edge = ragged.add(colony.sub(0.5).mul(-0.94)).add(wide.sub(0.5).mul(-0.53))
    const exposed = smoothstep(0.436, 0.819, edge).mul(exposure)
    return { exposed, layer }
  }
  function habitat(point: V3, potential: Scalar, surface = false) {
    const place = point.xz
    const read = surface ? (q: V2) => texture(noise, q).r : field
    const broad = read(place.mul(0.0016))
    const colony = read(place.mul(0.017).add(broad.mul(0.19)))
    const { exposed, layer } = substrate(place, broad, colony, surface)
    const s = read(place.mul(0.061).add(colony.mul(0.057)))
    const patchUV = place.div(patchSpan).add(vec2(colony, broad).mul(0.067))
    const patch = surface
      ? texture(atlas!.patch, patchUV)
      : texture(atlas!.patch, patchUV).level(float(0))
    const micro = colony
      .sub(0.5)
      .mul(0.51)
      .add(s.sub(0.5).mul(0.39))
      .add(broad.sub(0.5).mul(0.23))
      .add(patch.b.sub(0.35).mul(0.12))
    const atBank = smoothstep(0.19, 0.98, point.y.sub(level).add(micro.mul(0.68)))
    const frost = smoothstep(-540, -120, point.y.sub(line).add(micro.mul(470)))
    const viable = potential
      .add(micro)
      .mul(exposed.mul(-0.85).add(1))
      .mul(atBank)
      .mul(frost.oneMinus())
      .mul(cover)
    const density = smoothstep(0.07, 0.67, viable).mul(smoothstep(0.04, 0.17, potential))
    return { density, colony, s, patch, exposed, layer }
  }
  function gust(q: V2) {
    return field(q.add(wind.mul(0.54)).mul(0.0085))
      .sub(0.5)
      .mul(0.76)
      .add(
        field(q.add(wind.mul(0.29)).mul(0.043))
          .sub(0.5)
          .mul(0.34),
      )
      .mul(strength)
  }
  // Thin, two-sided leaves receive skylight, transmitted sunlight and
  // short-range self occlusion. All distance representations use the same
  // palette and the same metre-scale gust. Rock and soil stay separate.
  function leaf(point: V3, tip: Scalar, tone: Scalar, lean: Scalar, up: Scalar) {
    const site = point.xz.mul(vec2(1, -1))
    const area = texture(noise, turf ? site.mul(0.00179) : point.xz.mul(0.0038)).r
    const broad = texture(noise, site.mul(0.0116).add(area.mul(0.136))).r
    const warm = turf
      ? turf.curing(point, area, broad).mul(0.76).add(tone.mul(0.24))
      : area
          .mul(0.44)
          .add(texture(noise, point.xz.mul(0.022).add(area.mul(0.11))).r.mul(0.31))
          .add(tone.mul(0.25))
    const pigment = mix(
      color('#28391d'),
      palette.high,
      smoothstep(0.14, 0.85, warm.add(tone.mul(0.103))),
    )
    const straw = turf ? smoothstep(0.46, 0.72, warm).mul(0.68) : smoothstep(0.52, 0.79, warm).mul(0.56)
    const shade = mix(pigment, color('#afa04f'), straw)
    const exposure = tip
      .mul(turf ? 0.77 : 0.83)
      .add(turf ? 0.315 : 0.17)
      .mul(tone.mul(0.42).add(0.78))
    const sheen = pow(dot(ray, sun).saturate(), 5).mul(0.52)
    const land = up.mul(0.74).add(0.351)
    const translucent = land.mul(0.79).add(sheen).add(lean.sub(0.5).mul(0.31))
    const ambient = horizon.mul(0.665).add(sky.mul(0.56))
    const direct = light.mul(irradiance).mul(translucent).mul(1.99)
    const wave = gust(point.xz).mul(0.56).add(1)
    return shade.mul(exposure).mul(ambient.add(direct)).mul(wave)
  }
  const turf =
    world.terrain.elevation?.alpine?.turfDepth !== undefined
      ? turfMaterial({
          world,
          noise,
          p,
          ray,
          eye,
          sun,
          irradiance,
          visibility,
          palette,
          cover,
          line,
          gust,
        })
      : undefined
  const kernel =
    turf && compute && world.render.passes?.turfCompute !== false
      ? { gpu: compute, growth: turf.growth }
      : undefined
  function ground(soil: V3, n: V3, snow: Scalar, occlusion: Scalar) {
    if (world.render.passes?.grassCanopy === false) return soil
    if (turf) return turf.ground(soil, n, snow, occlusion)
    const fit = attribute('grassHabitat', 'float')
    const { density, colony, s, patch, exposed, layer } = habitat(p, fit, true)
    // Approximate the intersection of a grazing ray with the leaf tips,
    // then integrate light over the projected cover at the pixel footprint.
    const cos = dot(ray, n).abs().saturate()
    const depth = patch.b.mul(0.41).add(0.36).mul(height).div(cos.max(0.245))
    const q = p.xz.sub(ray.xz.mul(depth)).div(height.mul(7.6))
    const q2 = vec2(q.x.mul(0.57).sub(q.y.mul(0.69)), q.x.mul(0.69).add(q.y.mul(0.57)))
    const a = texture(atlas!.mat, q)
    const b = texture(atlas!.mat, q2.add(0.54))
    const blades = mix(a, b, smoothstep(0.26, 0.74, colony))
    const inv = float(1).div(blades.a.max(0.054))
    const length = blades.r.mul(inv)
    const tone = blades.g.mul(inv),
      tilt = blades.b.mul(inv)
    const slope = patch.rg.sub(0.5).mul(2)
    const land = vec3(layer.r.sub(0.5), 0, layer.g.oneMinus().sub(0.5))
    const crown = normalize(n.add(vec3(slope.x, 0, slope.y).mul(0.74)).add(land.mul(0.87)))
    const tuftLight = dot(crown, sun).saturate()
    const gap = pow(cos.oneMinus(), 2)
    const foliage = length.mul(0.4).add(0.34).add(patch.b.mul(0.35)).add(gap.mul(0.073))
    const canopy = leaf(p, foliage, tone.add(s.sub(0.5).mul(0.37)), tilt, tuftLight)
    const cut = smoothstep(2, reach.y.mul(0.89), distance)
    const interception = blades.a
      .mul(0.31)
      .add(0.39)
      .add(patch.a.mul(0.145))
      .add(gap.mul(0.19))
      .add(cut.mul(0.15))
    const amount = density.mul(interception).saturate().mul(snow.oneMinus())
    const shelter = occlusion.mul(0.65).add(0.35)
    const structure = colony.mul(0.41).add(s.mul(0.46)).add(0.51).add(patch.b.mul(0.21))
    const mineral = layer.b.sub(0.47).mul(1.42).add(0.91).clamp(0.38, 1.51)
    const bare = soil
      .mul(density.mul(-0.48).add(1))
      .mul(mix(float(1), mineral, exposed.mul(fit).mul(cover)))
    return mix(bare, canopy.mul(shelter).mul(structure), amount)
  }
  function blades(band: number, curves = false) {
    const mid = band !== 0,
      wide = band === 2
    const m = new SurfaceMaterial('grass', visibility, band + 1)
    m.side = T.DoubleSide
    const root = attribute('stemRoot', 'vec4'),
      traits = attribute('stemTraits', 'vec4')
    const family =
      !mid && turf && world.render.passes?.grassColonies ? attribute('stemGrade', 'vec4') : undefined
    const grade = family ? family.xy : attribute('stemGrade', 'vec2')
    const lineOfSight = root.xyz.sub(eye).length()
    const curve = curves ? attribute('leafCurve', 'vec4') : null
    const detail = smoothstep(0.85, leafCurveDistance, lineOfSight).oneMinus()
    let loc = curve ? positionGeometry.add(curve.xyz.mul(detail)) : positionGeometry

    const growth = kernel
      ? { grass: attribute('stemStand', 'vec4'), herb: attribute('stemHerb', 'vec4') }
      : turf?.growth(root.xyz, root.w)
    const site = growth ? undefined : habitat(root.xyz, root.w)
    // Short live cover survives in sheltered seams where taller fescue
    // thins. Both terms still vanish over bare rock, snow and open water.
    const density =
      family && growth
        ? growth.grass.y.mul(0.53).add(growth.herb.x.mul(0.54)).saturate()
        : growth
          ? growth.grass.y
          : site!.density
    const lift = growth ? growth.grass.w.mul(turf!.swellAt(lineOfSight)) : float(0)
    const start = wide ? reach.y : reach.x
    const limit = wide ? reach.z : mid ? reach.y : reach.x
    const out = smoothstep(limit.mul(mid ? 0.59 : 0.48), limit, lineOfSight).oneMinus()
    const fade = mid
      ? smoothstep(start.mul(wide ? 0.43 : 0.34), start.mul(0.83), lineOfSight).mul(out)
      : out
    const mass = smoothstep(traits.z.mul(0.69), traits.z.mul(0.69).add(0.31), density)
    const amplitude = growth
      ? growth.grass.x
      : site!.colony.mul(0.78).add(0.63).mul(site!.patch.b.mul(0.33).add(0.881))
    const scale = traits.w.mul(0.54).add(0.68).mul(amplitude).mul(height)
    const weight = mass.mul(fade).mul(growth ? growth.grass.z.mul(0.48).add(0.523) : 1)
    let size = scale.mul(weight)
    const canopy = growth && !mid
    const kind = uv().x
    const herb = smoothstep(1.78, 2, kind)
    const inflorescence = smoothstep(2.9, 3, kind)
    let dead: Scalar = float(0)
    if (family && growth && curve && world.render.passes?.grassDry !== false) {
      // Advance a dry front from the exposed tips. A blade's age stays
      // constant across both sides of its keel, even while the wind turns.
      const age = attribute('leafAge', 'float').add(traits.z.mul(1.79)).add(traits.w).fract()
      const season = age
        .add(family.w.sub(0.5).mul(0.19))
        .sub(growth.herb.w.sub(0.4).mul(0.38))
        .sub(turf!.moisture.sub(0.4).mul(0.29))
      const mature = smoothstep(0.76, 1.03, season).mul(herb.oneMinus()).mul(detail)
      const t = uv().y
      dead = smoothstep(0.83, 1.045, season.add(t.mul(0.13)))
        .mul(detail)
        .mul(herb.oneMinus())
      const droop = mature.mul(t.pow2())
      loc = vec3(
        loc.x.mul(droop.mul(0.28).add(1)),
        loc.y.mul(droop.mul(-0.7).add(1)),
        loc.z.mul(droop.mul(0.28).add(1)),
      )
    }
    const windWeight = loc.y.max(0).pow2()
    if (canopy) {
      const shape = growth.herb
      const fringe = shape.x
        .mul(fade)
        .mul(smoothstep(traits.z.mul(0.76), traits.z.mul(0.76).add(0.238), shape.y))
      const buds = smoothstep(flowerThreshold, 0.989, traits.w).mul(shape.z)
      const seed = mix(float(0.906), buds, inflorescence)
      const blades = family
        ? mass.mul(fade).mul(growth.grass.z.mul(0.26).add(0.78)).mul(family.z).min(1.09)
        : weight.mul(1.09)
      size = scale.mul(mix(blades, fringe.mul(seed), herb))
    }
    const bend = gust(root.xz)
      .mul(1.12)
      .add(0.153)
      .mul(curve ? mix(curve.w, windWeight, detail) : windWeight)
      .mul(size)
    // Low runners spread laterally across the moss. Keep full terrain
    // conformance for their roots where the ground falls away sharply.
    const runner = family ? smoothstep(0.42, 0.74, family.z).oneMinus().mul(herb.oneMinus()) : float(0)
    const horizontal = vec2(
      loc.x.mul(traits.x).sub(loc.z.mul(traits.y)),
      loc.z.mul(traits.x).add(loc.x.mul(traits.y)),
    )
      .mul(size)
      .mul(family ? runner.mul(0.55).add(1.46) : wide ? 2.64 : mid ? 1.08 : 1.49)
    // Conform the ribbon to its own ground triangle before adding wind.
    const rise = loc.y
      .mul(size)
      .add(
        dot(horizontal, grade).mul(
          mid ? float(1) : canopy ? inflorescence.oneMinus().mul(family ? 0.87 : 0.62) : float(0.43),
        ),
      )
    const relief = vec3(
      horizontal.x.add(bend),
      rise.add(lift.mul(0.868)),
      horizontal.y.add(bend.mul(0.36)),
    )
    m.positionNode = root.xyz.add(relief)
    const texel = mid && atlas ? texture(atlas.fin, uv()) : undefined
    const packed = texel?.rgb.div(texel.a.max(0.008))
    // A tiny triangle can hit an MSAA sample while missing its centre.
    // Integrate its colour towards the root's mean as leaf detail recedes
    // instead of wrapping extrapolated UVs through a second colour ramp.
    const stand = stands && mid
    const rate = stand ? varying(smoothstep(limit.mul(0.13), limit.mul(0.73), lineOfSight)) : float(0)
    const age = stand ? varying(traits.w.mul(0.282).add(0.306)) : float(0.5)
    const tip = stand ? mix(uv().y.saturate(), float(0.436), rate) : (packed?.r ?? uv().y.saturate())
    const tone = stand
      ? mix(uv().x.saturate(), age, rate.mul(0.72).add(0.213))
      : (packed?.g ?? uv().x.fract())
    const leaning =
      packed?.b ??
      normalize(vec3(traits.x, 0.7, traits.y))
        .dot(sun)
        .mul(0.5)
        .add(0.5)
    const slopeNormal = normalize(vec3(grade.x.negate(), 1, grade.y.negate()))
    const tint = family ? mix(tone, varying(family.w), 0.31) : tone
    const base = leaf(p, tip, tint, leaning, dot(slopeNormal, sun).saturate())
    let lit = mid
      ? base
      : mix(base, color('#957638').mul(irradiance.add(0.13)), smoothstep(3, 3.85, kind))
    if (stand) {
      const coverage = varying(density.mul(0.17).add(0.79))
      lit = lit.mul(coverage).mul(rate.mul(-0.132).add(1))
    }
    if (canopy) {
      // Derive the two-sided normal from offsets relative to this one
      // root, after the bend. Differentiating survey kilometres would lose
      // the fold of a millimetre-wide blade. Fade veins below two pixels.
      const displaced = varying(relief)
      const facet = dFdy(displaced).cross(dFdx(displaced))
      const n = facet.div(facet.length().max(1e-15))
      const face = dot(n, sun).abs()
      const edge = attribute('leafEdge', 'float')
      const edgeWidth = dFdx(edge).abs().add(dFdy(edge).abs())
      const close = smoothstep(0.074, 0.435, edgeWidth).oneMinus()
      const flank = edge.abs()
      const line = smoothstep(0.018, 0.124, flank).oneMinus()
      const phase = tip.mul(46).sub(flank.mul(4.81)).add(flank.pow2().mul(1.6))
      const cells = smoothstep(0.68, 0.999, phase.cos()).mul(smoothstep(0.05, 0.26, flank))
      const fringe = smoothstep(0.832, 1, flank)
      const force = edge.mul(0.13).add(line.mul(0.31)).add(cells.mul(0.088)).add(fringe.mul(0.232))
      const ribs = flank.mul(0.112).add(line.mul(0.235)).add(edge.mul(9.8).cos().mul(0.058))
      const age = varying(growth.herb.w.add(traits.z.mul(0.18)))
      const bloom = smoothstep(3.29, 3.47, kind)
      const grain = mix(ribs, force, herb).mul(close).mul(bloom.oneMinus()).add(1)
      const pigment = mix(
        color('#213722'),
        color('#759445'),
        smoothstep(0.22, 0.86, tone.mul(0.66).add(age.mul(0.43))),
      )
      const rim = pow(dot(ray, sun).saturate(), 4).mul(0.41)
      const skyFill = horizon.mul(0.55).add(sky.mul(0.57))
      const irradiated = skyFill.add(light.mul(irradiance).mul(face.mul(1.25).add(0.47).add(rim)))
      const leaf = pigment.mul(irradiated).mul(tip.mul(0.661).add(0.378))
      const striped = flank.mul(12).cos().mul(close).mul(0.051).add(0.941).add(edge.mul(0.047))
      const corolla = mix(color('#bb7928'), color('#f7eed5'), smoothstep(3.525, 3.758, kind)).mul(
        striped,
      )
      const pollen = mix(color('#9a4b08'), color('#ffc044'), smoothstep(4.1, 4.59, kind))
      const seed = mix(corolla, pollen, smoothstep(3.98, 4, kind))
      const petal = mix(leaf, seed.mul(irradiated).mul(0.831), bloom)
      const sheen = pow(
        dot(n, normalize(sun.sub(ray)))
          .abs()
          .saturate(),
        28,
      ).mul(0.037)
      const gloss = light.mul(irradiance).mul(sheen).mul(tip)
      const straw = base.mul(face.mul(0.42).add(0.701)).mul(age.mul(0.27).add(0.816))
      let fescue = straw
      if (family) {
        const dry = smoothstep(0.62, 0.82, tint).mul(smoothstep(0.23, 0.93, tip))
        const pigment = mix(vec3(0.86, 1, 0.96), vec3(1.44, 1.03, 0.84), dry)
        fescue = straw.mul(tip.mul(0.65).add(0.58)).mul(pigment)
        const cured = varying(dead).saturate()
        if (curve && world.render.passes?.grassDry !== false) {
          const fibre = mix(color('#553621'), color('#bd995a'), tip.mul(0.52).add(tint.mul(0.43)))
          const lamp = skyFill.mul(0.66).add(light.mul(irradiance).mul(face.mul(1.09).add(0.37)))
          fescue = mix(fescue, fibre.mul(lamp).mul(tip.mul(0.71).add(0.36)), cured)
        }
        if (curve && world.render.passes?.grassFolds !== false) {
          // Width contracts at the apex. Stretch the fine ribs along the
          // tapered section and filter them before they become subpixel.
          const section = edge.div(tip.oneMinus().mul(3.4).clamp(0.16, 1))
          const phase = section.mul(27).add(tip.mul(12).sin().mul(0.49))
          const resolved = smoothstep(0.75, 3, dFdx(phase).abs().add(dFdy(phase).abs())).oneMinus()
          const vein = phase.cos().mul(0.072).add(phase.mul(1.71).sin().mul(0.038))
          const wax = smoothstep(0.68, 0.99, section.abs()).mul(0.13)
          const micro = vein.add(wax).mul(resolved).mul(varying(detail))
          fescue = fescue.mul(micro.add(1))
        }
        if (world.render.passes?.grassTransmission !== false) {
          // The winding of a two-sided ribbon reverses in the wind.
          // Orient its actual deformed face towards the observer.
          const back = dot(n, ray).sign().mul(dot(n, sun)).saturate()
          const forward = dot(ray, sun).saturate().pow(3)
          const canopyDepth = varying(density.mul(family.z)).mul(tip.oneMinus())
          const escape = exp(canopyDepth.mul(-1.04).div(sun.y.max(0.22)))
          const thin = tip.mul(0.57).add(0.36).mul(line.mul(close).mul(-0.39).add(1))
          const scattered = mix(vec3(0.157, 0.284, 0.041), vec3(0.31, 0.182, 0.049), cured)
          const direct = irradiance.mul(back).mul(forward.mul(1.82).add(0.68))
          const filtered = throughGrass.mul(back.mul(0.51).add(0.32)).mul(forward.mul(0.73).add(0.68))
          const transmitted = light.mul(direct.add(filtered)).mul(scattered).mul(thin).mul(escape)
          fescue = fescue.mul(escape.mul(0.26).add(0.74)).add(transmitted)
        }
      }
      lit = mix(fescue, petal, herb).mul(grain).add(gloss)
    }
    const air = horizon.mul(0.65).add(sky.mul(0.23))
    const tr = exp(distance.mul(haze).mul(-0.000163))
    const final = mix(air, lit, tr).mul(
      smoothstep(0.26, 0.82, screenUV.sub(0.5).length()).mul(-0.31).add(1),
    )
    if (texel) {
      const opacity = smoothstep(0.075, 0.68, texel.a)
      m.alphaToCoverage = true
      m.fragmentNode = Fn(() => {
        const output = vec4(final, opacity).toVar()
        opacity.lessThan(0.015).discard()
        return output
      })()
    } else m.fragmentNode = vec4(final, 1)
    return m
  }
  const near = blades(0),
    mid = blades(1),
    fringe = blades(2)
  const curved = turf && world.render.passes?.grassCurves !== false ? blades(0, true) : undefined
  const litter =
    turf && curved && world.render.passes?.grassColonies && world.render.passes.grassLitter !== false
      ? litterMaterial(
          turf,
          eye,
          height,
          sun,
          light.mul(1),
          horizon.mul(0.55).add(sky.mul(0.57)),
          irradiance,
          visibility,
        )
      : undefined
  return {
    litter,
    reach,
    turf,
    kernel,
    stands,
    curved,
    ground,
    near,
    mid,
    fringe,
    slabs: rock.maps.slabs,
    ready: Promise.all([turf?.ready, rock.ready]),
    update(frame: Frame) {
      turf?.update(frame)
      eye.value.set(...frame.pose.eye)
      exposure.value = 0.45 + 0.55 * frame.weathering
      height.value = frame.grassHeight
      cover.value = frame.cover
      line.value = frame.snowLine
      strength.value = Math.min(1, Math.abs(frame.environment.wind) / 12)
    },
    dispose() {
      turf?.dispose()
      litter?.dispose()
      curved?.dispose()
      near.dispose()
      mid.dispose()
      fringe.dispose()
      atlas?.dispose()
      rock.dispose()
    },
  }
}
