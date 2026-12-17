import type { grassMaterial } from './grass-material'
import { physicalSurface } from './brdf'
import {
  dFdx,
  dFdy,
  uv,
  positionWorld,
  attribute,
  color,
  dot,
  exp,
  float,
  mix,
  normalWorld,
  normalize,
  positionLocal,
  pow,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl'
import * as T from 'three/webgpu'
import type { World } from '../engine/world'
import type { Frame } from '../engine/time'
import { surfaceMaps } from './surface-maps'
import { strata, plane } from './strata'
import type { PigmentNodes } from './pigments'
import { localOcclusion } from './occlusion'
import stone from '../../assets/tundra/stone.jpg?url'
import moss from '../../assets/tundra/lichen.jpg?url'
import shingle from '../../assets/tundra/shingle.jpg?url'
import rockScan from '../../assets/alpine/crag-relief.jpg?url'
import rockSurface from '../../assets/alpine/crag-patina.jpg?url'
import eiger from '../../assets/alpine/jungfrau.jpg?url'
import trollveggen from '../../assets/alpine/romsdalen.jpg?url'

export type ScanMaps = { color: T.Texture; normal: T.Texture; arm: T.Texture }

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

// The surveyed field is linear, north at the top. Decode the upper
// hemisphere and signed curvature before applying snow or rock detail.
// The 512 m margin matches the blend into the regional DSM in alpine-relief.
function faceSurvey(map: T.Texture, p: V3, n: V3, dist: Scalar, swiss: boolean) {
  const rel = p.xz.sub(swiss ? vec2(2800, 760) : vec2(590, 420))
  const sample = texture(map, rel.mul(vec2(1, -1)).div(13600).add(0.5))
  const u = sample.rg.sub(0.5).mul(255 / 127)
  const sq = dot(u, u)
  const normal = vec3(u.x.mul(2), sq.oneMinus().max(0.001), u.y.mul(2)).div(sq.add(1))
  const weight = smoothstep(6288, 6770, rel.x.abs().max(rel.y.abs()))
    .oneMinus()
    .mul(smoothstep(83, 395, dist))
  return {
    normal: normalize(mix(n, normal, weight.mul(0.96))),
    cup: sample.b.sub(0.5).mul(2).mul(weight),
  }
}

// Recover the cotangent frame after the instance's non-uniform scaling.
// A UV seam can be degenerate on a small stone. Give it the mesh normal.
function scanGradient(n: V3, rg: T.Node<'vec2'>) {
  const a = dFdy(positionWorld).cross(n),
    b = n.cross(dFdx(positionWorld))
  const u = dFdx(uv()),
    v = dFdy(uv())
  const t = a.mul(u.x).add(b.mul(v.x)),
    s = a.mul(u.y).add(b.mul(v.y))
  const scale = dot(t, t).max(dot(s, s)).max(1e-18).inverseSqrt()
  return t
    .mul(rg.x.sub(0.5))
    .add(s.mul(rg.y.sub(0.5)))
    .mul(scale.mul(2.15))
}

export function alpineSurface(
  world: World,
  noise: T.Texture,
  p: V3,
  ray: V3,
  dist: Scalar,
  sun: V3,
  irradiance: Scalar,
  palette: PigmentNodes,
  sward: ReturnType<typeof grassMaterial>,
) {
  const terrain = world.terrain,
    site = terrain.elevation!
  const stones = !!world.rocks?.length
  const photos = surfaceMaps({
    stone,
    moss,
    shingle,
    scan: stones ? rockScan : undefined,
    patina: stones ? rockSurface : undefined,
    survey: site.id === 'jungfrau' ? eiger : site.id === 'romsdalen' ? trollveggen : undefined,
  })
  const maps = photos.maps
  const contacts = localOcclusion(site.focus ?? [0, 0], p, 172)
  const detail = world.rocks?.[0] ? localOcclusion(world.rocks[0].center, p, 54) : undefined
  const snowLine = uniform(terrain.snowLine),
    drift = uniform(0),
    cover = uniform(0),
    wet = uniform(0),
    weathering = uniform(0)
  const bedding = uniform(new T.Vector3()),
    mineral = uniform(0)
  const sky = color(world.environment.zenith),
    horizon = color(world.environment.horizon),
    solar = color(world.environment.sun)
  const level = world.water?.level ?? -50000
  const river = world.water?.shoreDepth !== undefined
  const field = (q: T.Node<'vec2'>) => texture(noise, q)
  const macro = field(p.xz.mul(0.00031).add(p.y.mul(0.000027)))
  const ledge = field(
    p.xz
      .add(p.y.mul(vec2(-0.13, 0.37)))
      .mul(0.00145)
      .add(macro.rr.mul(0.079)),
  )
  const fleck = field(
    p.xz
      .add(p.y.mul(vec2(0.44, -0.57)))
      .mul(0.017)
      .add(ledge.rg.mul(0.012)),
  )
  const warp = vec3(macro.r, ledge.r, fleck.r).sub(0.5)
  function ground(boulder: boolean, source?: ScanMaps) {
    const survey =
      maps.survey && !boulder
        ? faceSurvey(maps.survey, p, normalWorld, dist, site.id === 'jungfrau')
        : undefined
    // The survey is a single height per plan position. On a near-vertical
    // wall it can stretch one footprint over a high cliff. Transition
    // towards the local plane there and resolve the rock in three axes.
    const front = smoothstep(0.14, 0.594, normalWorld.y)
    const n = survey
      ? normalize(mix(normalWorld, survey.normal, front.mul(0.65).add(0.35)))
      : normalWorld
    const cup = survey?.cup.mul(front.mul(0.69).add(0.31)) ?? float(0)
    const scan = boulder ? texture(source?.normal ?? maps.scan!, uv()) : undefined
    const patina = boulder && !source ? texture(maps.patina!, uv()) : undefined
    const arm = source ? texture(source.arm, uv()) : undefined
    const squared = n.mul(n),
      power = squared.mul(squared)
    const w = power.div(dot(power, vec3(1)).max(0.00001))
    const big = strata(sward.slabs, p.mul(vec3(0.0023, 0.0035, 0.0023)).add(warp.mul(0.042)), w)
    const ribs = strata(maps.stone, p.mul(vec3(0.012, 0.029, 0.012)).add(warp.mul(0.035)), w)
    const chips = strata(
      maps.stone,
      p.mul(boulder ? 0.71 : 0.29).add(warp.mul(boulder ? 0.067 : 0.025)),
      w,
    )
    const moss = boulder
      ? strata(maps.moss, p.mul(0.56), w)
      : plane(maps.moss, p.mul(0.48).add(warp.mul(0.07)))
    const pebbles = plane(maps.shingle, p.mul(0.61))
    const grass = field(p.xz.mul(0.27).add(fleck.rr.mul(0.13)))
    const near = smoothstep(35, 350, dist).oneMinus()
    const fracture = boulder
      ? strata(sward.slabs, p.mul(vec3(1.85, 3.11, 1.85)).add(warp.mul(0.176)), w)
      : undefined
    const sheltered =
      (terrain.weathering !== undefined || terrain.snowDrift !== undefined) && !boulder
        ? attribute('shelter', 'float')
        : float(0)
    const runoff = terrain.weathering !== undefined && !boulder ? attribute('runoff', 'float') : float(0)
    const hot = macro.r.sub(0.48).mul(0.39).add(ledge.r.sub(0.5).mul(0.36))
    const rough = big.value
      .sub(0.466)
      .mul(0.78)
      .add(ribs.value.sub(0.466).mul(0.83))
      .add(chips.value.sub(0.466).mul(0.91))
    const mineralPlane = dot(p, bedding).add(ledge.r.mul(0.46)).add(macro.r.mul(3.5))
    const wave = field(
      vec2(mineralPlane.mul(0.084), p.x.mul(0.00016).sub(p.z.mul(0.00012)).add(ledge.r.mul(0.11))),
    )
    const lamina = wave.r.sub(0.48).mul(0.96).add(mineralPlane.mul(6.2832).sin().mul(0.052))
    const cluster = hot.add(fleck.r.sub(0.5).mul(0.24)).add(rough.mul(0.41))
    const skyAccess = sheltered.mul(0.15).add(runoff.mul(0.21)).mul(weathering).add(cup.mul(0.13))
    const vein = n.y.add(rough.mul(0.39)).add(ledge.r.sub(0.5).mul(0.34))
    const bank = p.y.sub(level).add(fleck.r.sub(0.5).mul(0.49)).add(pebbles.value.sub(0.46).mul(0.29))
    const shore = smoothstep(0.15, 1.49, bank).oneMinus()
    // Temperature limits the overall snow cover. The local angle of repose
    // leaves ribs of dark rock exposed even above the nominal snowline.
    const above = p.y.sub(snowLine)
    const snowShape = above
      .mul(0.00137)
      .add(n.y.sub(0.69).mul(0.84))
      .add(cluster)
      .add(skyAccess.sub(n.z.mul(0.135)).mul(drift))
      .add(lamina.mul(0.18))
    const wall = smoothstep(0.19, 0.695, normalWorld.y).oneMinus()
    const cleavage = field(
      vec2(p.x.sub(p.z.mul(0.58)).mul(0.0023), p.y.mul(0.0114)).add(ledge.rr.mul(0.065)),
    )
    const joint = big.value.sub(0.473).mul(0.86).add(ribs.value.sub(0.461).mul(0.54))
    const bench = cleavage.r
      .sub(0.49)
      .mul(0.61)
      .add(lamina.mul(0.87))
      .add(rough.mul(0.39))
      .add(joint.mul(0.76))
    const beddingFace = mix(vein, normalWorld.y.add(rough.mul(0.48)), wall.mul(0.61))
    const slopeHold = beddingFace
      .add(cup.mul(0.09))
      .add(above.mul(0.00009).clamp(-0.12, 0.093))
      .add(bench.mul(wall.mul(1.18).add(0.19)))
      .sub(wall.mul(0.199))
      .add(sheltered.mul(0.1))
      .add(fleck.r.sub(0.5).mul(0.21))
    const snow = smoothstep(-0.119, 0.118, snowShape)
      .mul(smoothstep(0.406, 0.677, slopeHold))
      .mul(boulder ? 0.53 : 1)
    const high = smoothstep(-570, -75, above.add(cluster.mul(630)))
    const growth = n.y
      .mul(0.81)
      .add(cover.mul(0.6))
      .add(cluster.mul(0.96))
      .add(moss.value.sub(0.47).mul(0.41))
      .add(skyAccess.mul(0.44))
      .sub(high.mul(0.705))
      .sub(boulder ? 0.133 : 0.033)
      .add(patina ? patina.g.sub(0.38).mul(0.46) : float(0))
    // Moss grows separately in cracks and on rock caps. Bare soil retains
    // a neutral mineral colour, even when all grass proxies are disabled.
    const cragHabitat = boulder ? float(1) : smoothstep(0.43, 0.91, n.y).oneMinus().mul(0.74)
    const skin = boulder && !source ? sward.turf?.caps(p, n, growth) : undefined
    const turf = (skin?.mass ?? smoothstep(0.93, 1.18, growth))
      .mul(smoothstep(0.24, 1.09, bank))
      .mul(cover)
      .mul(source ? 0.14 : cragHabitat)
    // Capillary darkening follows the actual face, including the vertical
    // sides of stones. Keep the saturated toe narrower than the gravel bar.
    const height = p.y.sub(level)
    const saturated = smoothstep(
      0.012,
      boulder ? 0.23 : 0.39,
      height.add(fleck.g.sub(0.5).mul(0.11)).add(chips.value.sub(0.46).mul(0.12)),
    ).oneMinus()
    const damp = (river ? saturated.mul(0.69).add(shore.mul(0.12)) : shore.mul(0.59))
      .add(wet.mul(0.57))
      .add(runoff.mul(0.22))
      .saturate()
    const greenShade = macro.r.mul(0.41).add(ledge.r.mul(0.35)).add(fleck.r.mul(0.24))
    const grassColor = mix(color('#354623'), palette.high, smoothstep(0.26, 0.66, greenShade))
    const gold = smoothstep(0.56, 0.86, ledge.r.mul(0.64).add(fleck.r.mul(0.36))).mul(0.33)
    const vegetation =
      skin?.cushion ?? mix(grassColor, color('#928b48'), gold).mul(boulder ? 0.66 : 0.81)
    let rock = palette.rock.mul(1.14).mul(damp.mul(-0.47).add(1))
    if (patina) {
      // Colour and exposure vary on the scale of individual outcrops.
      // Use the scan for fine structure instead of painting over its seams.
      const mineralTone = fleck.g.mul(0.38).add(fleck.r.mul(0.62))
      rock = rock
        .mul(mix(vec3(0.79, 0.89, 1.01), vec3(1.96, 1.64, 1.27), mineralTone))
        .mul(vec3(1.008, 0.996, 0.97).add(vec3(0.83, 0.21, -0.45).mul(patina.r.sub(0.48))))
    }
    if (terrain.strata) {
      const oxide = mix(
        palette.oxide,
        palette.tuff,
        smoothstep(-0.34, 0.22, lamina.add(cluster.mul(0.59))),
      )
      const bare = smoothstep(
        -0.36,
        0.17,
        cluster.add(ledge.r.sub(0.56)).add(lamina.mul(0.44)).sub(runoff.mul(0.24)),
      )
      rock = mix(rock, oxide, mineral.mul(bare).mul(0.9))
    }
    const gravel = shore.mul(boulder ? 0 : 0.9)
    const local = mix(mix(chips.value, pebbles.value, gravel), moss.value, turf)
    const groundTone = big.value
      .sub(0.466)
      .mul(0.86)
      .add(ribs.value.sub(0.466).mul(1.21))
      .add(local.sub(0.466).mul(1.96))
      .add(fleck.r.sub(0.5).mul(0.3))
      .add(ledge.r.sub(0.48).mul(0.38))
      .add(lamina.mul(0.27))
      .add(grass.g.sub(0.5).mul(0.135).mul(turf).mul(near))
      .mul(snow.mul(-0.81).add(1))
      .add(0.99)
      .clamp(0.29, 1.71)
    const weathered =
      scan && fracture
        ? groundTone
            .sub(1)
            .mul(0.44)
            .add(scan.b.sub(0.48).mul(1.53))
            .add(fracture.value.sub(0.46).mul(0.49))
            .add(chips.value.sub(0.467).mul(0.31))
            .add(1.04)
            .clamp(0.37, 1.78)
        : groundTone.add(bench.mul(wall).mul(0.35).mul(snow.oneMinus())).max(0.18)
    const tone = skin
      ? mix(weathered, skin.tone.sub(0.468).mul(1.64).add(0.878).clamp(0.33, 1.32), turf)
      : weathered
    const humus = boulder
      ? float(0)
      : smoothstep(0.51, 0.88, n.y)
          .mul(smoothstep(0.09, 1.25, bank))
          .mul(high.oneMinus())
    const shingle = river
      ? vec3(1.25, 1.11, 0.95).mul(palette.rock).mul(saturated.mul(-0.57).add(1))
      : palette.rock.mul(0.87)
    const bareRock = source
      ? texture(source.color, uv())
          .rgb.mul(vec3(1.14, 1.34, 1.62))
          .mul(damp.mul(-0.43).add(1))
      : mix(rock, shingle, gravel.mul(0.74))
    const floor = mix(bareRock, color('#514639').mul(damp.mul(-0.48).add(1)), humus.mul(0.74))
    const vegetationOrRock = mix(floor, vegetation, turf)
    const snowTint = mix(color('#a5bfd4'), color('#e5eef9'), smoothstep(-0.22, 0.3, snowShape))
    const pigment = mix(vegetationOrRock, snowTint, snow)
    const broad = big.gradient.mul(0.96).add(ribs.gradient.mul(1.59))
    const micro = mix(mix(chips.gradient, pebbles.gradient, gravel), moss.gradient, turf)
    const rockGrad =
      source && scan
        ? scanGradient(n, scan.rg).add(micro.mul(0.15))
        : scan && fracture
          ? scanGradient(n, scan.rg).add(micro.mul(0.72)).add(fracture.gradient.mul(0.83))
          : broad.mul(turf.mul(-0.65).add(1)).add(micro.mul(1.84))
    const grad = (skin ? mix(rockGrad, skin.gradient, turf) : rockGrad).mul(snow.mul(-0.65).add(1))
    const normal = normalize(n.add(grad.sub(n.mul(dot(n, grad)))))
    const dirt = arm
      ? arm.r.mul(0.59).add(0.41)
      : boulder
        ? smoothstep(-0.24, 0.28, positionLocal.y).mul(0.56).add(0.44)
        : (detail ? contacts.ao.max(detail.ao) : contacts.ao).mul(-0.67).add(1)
    const recess = skyAccess.mul(-0.73).add(1).clamp(0.49, 1.15)
    const occlusion = dirt.mul(recess).mul(cup.mul(-0.31).add(1))
    const ambient = sky
      .mul(0.61)
      .add(horizon.mul(n.y.mul(0.28).add(0.32)))
      .add(color('#393329').mul(n.y.oneMinus()))
    const sunlit = solar.mul(irradiance).mul(2.6)
    const pigmentLinear = pigment.mul(source ? 1 : tone.mul(tone)).mul(dirt.mul(0.39).add(0.61))
    if ((arm || patina) && world.render.passes?.rockBRDF) {
      // The blue channel of the packed patina is scanned roughness. Keep
      // lichen and snow porous where the exposed mineral carries a wet film.
      const exposed = turf.oneMinus().mul(snow.oneMinus())
      // Once submerged the upper water interface belongs to the river
      // shader. Do not reflect the sun off a second water film below it.
      const inAir = river ? smoothstep(-0.035, 0.025, height) : float(1)
      const film = damp.pow2().mul(exposed).mul(inAir)
      const dry = arm ? arm.g.clamp(0.25, 0.98) : patina!.b.mul(0.68).add(0.24).clamp(0.47, 0.94)
      const roughness = mix(float(0.89), mix(dry, dry.mul(0.3).add(0.075), film), exposed)
      const brdf = physicalSurface({
        normal,
        baseColor: pigmentLinear,
        metallic: float(0),
        roughness,
        dielectricF0: mix(float(0.041), float(0.02037), film),
      })
      const view = ray.negate()
      // The existing sunlight is calibrated for unit Lambertian albedo.
      const nv = dot(normal, view).saturate()
      // Silhouette pixels can see the back of a scanned microfacet. Keep
      // the porous substrate visible where the film turns away from us.
      const visibility = smoothstep(0, 0.28, nv).mul(smoothstep(-0.08, 0.23, dot(n, sun)))
      const glossy = exposed.mul(film.mul(0.64).add(0.12)).mul(visibility).mul(inAir)
      const direct = mix(
        brdf.diffuse.mul(dot(normal, sun).saturate()),
        brdf.direct(view, sun).mul(Math.PI),
        glossy,
      ).mul(sunlit)
      const reflectedY = normal.y.mul(nv).mul(2).sub(view.y)
      const skyLight = mix(horizon, sky, smoothstep(0, 0.91, reflectedY))
      const surroundings = mix(color('#393329'), skyLight, smoothstep(-0.34, 0.41, reflectedY))
      const grazing = pow(nv.oneMinus(), 5).mul(roughness.oneMinus())
      const reflected = mix(brdf.f0, vec3(1), grazing)
        .mul(exposed)
        .mul(film.mul(0.69).add(0.26))
        .mul(inAir)
      const indirect = brdf.diffuse
        .mul(reflected.oneMinus())
        .mul(ambient)
        .add(surroundings.mul(reflected).mul(0.44))
      const light = direct.add(indirect.mul(occlusion))
      if (!river || world.render.passes.waterRefraction) return light
      return submerged(light, height)
    }
    const diffuse = dot(normal, sun).saturate()
    const lambert = sunlit.mul(diffuse).add(ambient.mul(occlusion))
    const facing = dot(normal, ray.negate()).saturate()
    const fresnel = pow(facing.oneMinus(), 4).mul(0.13).add(0.027)
    const gloss = pow(
      dot(normal, normalize(sun.sub(ray))).saturate(),
      patina ? patina.b.mul(-55).add(96) : float(62),
    )
    const sparkle = river
      ? sunlit.mul(gloss.mul(boulder ? 3.2 : 2.1)).add(horizon.mul(boulder ? 0.36 : 0.19))
      : sunlit.mul(gloss.mul(3.7)).add(horizon.mul(0.27))
    const sheen = river ? damp.pow2().mul(smoothstep(-0.04, 0.02, height)) : damp
    const wetLobe = sparkle.mul(fresnel).mul(sheen).mul(turf.mul(-0.88).add(1)).mul(snow.oneMinus())
    const soil = pigmentLinear.mul(lambert).add(wetLobe.mul(occlusion))
    const surface = boulder ? soil : sward.ground(soil, n, snow, occlusion)
    if (!river || world.render.passes?.waterRefraction) return surface
    return submerged(surface, height)
  }
  function submerged(surface: V3, height: Scalar) {
    // Apply extinction to the visible opaque fragment, not the terrain
    // under a boulder. The water pass adds the interface reflection once.
    const path = height.negate().max(0).div(ray.y.abs().max(0.37))
    const through = exp(vec3(-3.8, -2.15, -1.83).mul(path))
    return mix(palette.water.mul(irradiance.mul(0.52).add(0.54)), surface, through)
  }
  function riverbed(offset: T.Node<'vec2'>) {
    // The refracted sample uses the bank's stone sizes and world origin.
    const sample = plane(maps.shingle, p.add(vec3(offset.x, 0, offset.y)).mul(0.61))
    const n = normalize(vec3(0, 1, 0).add(sample.gradient.mul(2.17)))
    const tone = sample.value.sub(0.46).mul(2.53).add(0.76).clamp(0.13, 1.48)
    return palette.rock.mul(tone.pow2()).mul(dot(n, sun).saturate().mul(irradiance).mul(1.38).add(0.55))
  }
  const under = (detail ? contacts.ao.max(detail.ao) : contacts.ao).mul(-0.67).add(1)
  const coats = sward.turf?.coats(under)
  return {
    ground,
    coats,
    riverbed,
    wake(upstream: T.Node<'vec2'>) {
      // A short downstream shadow of the same rocks that darken the bed.
      const field = detail ?? contacts
      return field.ao
        .max(contacts.ao)
        .max(field.offset(upstream.mul(0.32)).mul(0.79))
        .max(field.offset(upstream.mul(0.81)).mul(0.47))
    },
    ready: Promise.all([photos.ready, sward.ready]).then(() => {}),
    setContacts(data: Parameters<typeof contacts.set>[0]) {
      // Live turf owns the herb shadows. A permanent print would darken
      // the mineral surface even after the author sets coverage to zero.
      const fixed = sward.turf ? { rocks: data.rocks, plants: [] } : data
      contacts.set(fixed)
      detail?.set(fixed)
    },
    dispose() {
      coats?.dispose()
      photos.dispose()
      contacts.dispose()
      detail?.dispose()
    },
    update(frame: Frame) {
      snowLine.value = frame.snowLine
      drift.value = frame.snowDrift
      wet.value = frame.wetness
      cover.value = frame.cover
      weathering.value = frame.weathering
      const layers = frame.strata
      const heading = ((layers?.heading ?? 33) * Math.PI) / 180
      const slope = Math.tan(((layers?.dip ?? -12) * Math.PI) / 180)
      bedding.value
        .set(-Math.sin(heading) * slope, 1, Math.cos(heading) * slope)
        .divideScalar(layers?.period ?? 74)
      mineral.value = layers?.strength ?? 0
    },
  }
}
