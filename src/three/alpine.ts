import { scanTiles } from './virtual/scan-tiles'
import type { adaptiveScanMaps } from './virtual/scan-material'
import { gneiss } from './gneiss'
import { compact } from './compact-alpine'
import type { grassMaterial } from './grass-material'
import { groundContact } from './ground-contact'
import type { Geometry } from '../../packages/engine/src/compile'
import { bankMaps } from './bank-maps'
import { bankSurface } from './layered-material'
import { physicalSurface } from './brdf'
import {
  cameraPosition,
  cameraWorldMatrix,
  dFdx,
  dFdy,
  uv,
  positionView,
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
  vec4,
} from 'three/tsl'
import * as T from 'three/webgpu'
import type { World } from '../../packages/engine/src/world'
import type { Frame } from '../../packages/engine/src/time'
import { surfaceMaps } from './surface-maps'
import { strata, plane } from './strata'
import type { PigmentNodes } from './pigments'
import { localOcclusion } from './occlusion'
import stone from '../../examples/studio/assets/tundra/stone.jpg?url'
import moss from '../../examples/studio/assets/tundra/lichen.jpg?url'
import shingle from '../../examples/studio/assets/tundra/shingle.jpg?url'
import rockScan from '../../examples/studio/assets/alpine/crag-relief.jpg?url'
import rockSurface from '../../examples/studio/assets/alpine/crag-patina.jpg?url'
import eiger from '../../examples/studio/assets/alpine/jungfrau.jpg?url'
import trollveggen from '../../examples/studio/assets/alpine/romsdalen.jpg?url'

type FixedScanMaps = { color: T.Texture; normal: T.Texture } & (
  | { arm: T.Texture; detail?: never }
  | { detail: T.Texture; arm?: never }
)

export type ScanMaps = FixedScanMaps | ReturnType<typeof adaptiveScanMaps>['maps']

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
export function scanGradient(n: V3, rg: T.Node<'vec2'>, position: V3 = positionWorld) {
  const a = dFdy(position).cross(n),
    b = n.cross(dFdx(position))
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

// The survey UVs cover metres of rock. Restore sub-centimetre grain with
// already-resident, mip-filtered fields. Differentiate near the eye
// before adding the world offset to avoid 4.7 km float quantisation.
function scanGrain(
  joints: T.Texture,
  stone: T.Texture,
  grit: T.Texture,
  noise: T.Texture,
  w: V3,
  dist: Scalar,
  tiles?: T.DataArrayTexture,
) {
  const relative = cameraWorldMatrix.mul(vec4(positionView, 0)).xyz
  // All frequencies make integer cycles across 64 m and the 8192 m origin cell.
  const local = relative.add(cameraPosition.mod(64))
  const seams = strata(joints, local.mul(vec3(0.875, 1.25, 0.875)), w)
  const warp = texture(noise, local.xz.mul(0.625).add(local.y.mul(vec2(-0.375, 0.5)))).gba.sub(0.5)
  const flecks = strata(tiles ?? stone, local.mul(3.625).add(warp.mul(0.015)), w, tiles ? 0 : undefined)
  const crystals = strata(tiles ?? grit, local.mul(4.875).sub(warp.mul(0.022)), w, tiles ? 1 : undefined)
  // The two oblique projections prevent stretching along the cut face.
  // At a grazing angle the mip chain averages the smallest inclusions.
  const first = texture(
    noise,
    local.xy
      .mul(11.625)
      .add(local.z.mul(vec2(3.75, -5.125)))
      .add(warp.xy.mul(0.021)),
  )
  const second = texture(
    noise,
    local.zx
      .mul(15.125)
      .add(local.y.mul(vec2(-8.125, 5.875)))
      .sub(warp.zx.mul(0.019)),
  )
  const mica = first.g.mul(0.53).add(second.b.mul(0.47))
  const facet = vec3(first.b, second.g, second.b).sub(0.5)
  const vein = smoothstep(0.54, 0.73, mica)
    .mul(0.49)
    .sub(smoothstep(0.25, 0.44, mica).oneMinus().mul(0.43))
  const strength = smoothstep(0.65, 4.5, dist).oneMinus()
  const sparkle = crystals.value.sub(0.466).mul(flecks.value.mul(2.3).add(1.85))
  const contrast = seams.value
    .sub(0.456)
    .mul(1.65)
    .add(flecks.value.sub(0.466).mul(1.25))
    .add(sparkle)
    .add(vein)
  return {
    relative,
    gradient: seams.gradient
      .mul(1.15)
      .add(flecks.gradient.mul(1.26))
      .add(crystals.gradient.mul(1.15))
      .add(facet.mul(0.33))
      .mul(strength),
    light: contrast.mul(strength).add(1).clamp(0.32, 1.85),
  }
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
  const source = world.render.passes?.compactAlpine
    ? compact.land
    : { stone, moss, shingle, scan: rockScan, patina: rockSurface }
  const joints = world.render.passes?.rockFissures ? gneiss() : undefined
  const projected = world.render.passes?.cloudDetail || world.render.passes?.cloudOcclusion
  const sharedMoss = projected ? sward.turf?.moss : undefined
  const bedContact = !!(world.render.passes?.layeredMaterials || world.water?.windFetch)
  const photos = surfaceMaps({
    ...source,
    moss: sharedMoss && (bedContact || !stones) ? undefined : source.moss,
    scan: stones ? source.scan : undefined,
    patina: stones ? source.patina : undefined,
    survey: world.render.passes?.compactAlpine
      ? undefined
      : site.id === 'jungfrau'
        ? eiger
        : site.id === 'romsdalen'
          ? trollveggen
          : undefined,
  })
  const maps = photos.maps
  const amounts = uniform(new T.Vector4(1, 1, 1, 1)),
    detailStrength = uniform(1)
  const layers = world.render.passes?.layeredMaterials
    ? bankMaps(world.render.passes.compactAlpine ? compact.bank : undefined)
    : undefined
  const foot = bedContact && stones ? groundContact(site.focus ?? [0, 0]) : undefined
  const lichen = maps.moss ?? sharedMoss!
  const tileSet =
    world.render.virtualGeometry?.scans?.multiscale === 'predictive'
      ? scanTiles(
          [maps.stone, maps.shingle, sward.slabs, lichen],
          Promise.all([photos.ready, sward.ready]),
          world.render.passes?.compactAlpine ? 512 : 1024,
        )
      : undefined
  const contacts = localOcclusion(
    site.focus ?? [0, 0],
    p,
    172,
    world.rocks?.[0] ? { focus: world.rocks[0].center, span: 54 } : undefined,
  )
  const detail = contacts.detail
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
    if (world.render.passes?.alpineClay) {
      // Keep the actual geometry and occluders. Omit the survey normal,
      // pigment, films, procedural detail and every material AO term.
      const diffuse = dot(normalWorld, sun).saturate()
      const fill = sky
        .mul(0.61)
        .add(horizon.mul(normalWorld.y.mul(0.28).add(0.32)))
        .add(color('#393329').mul(normalWorld.y.oneMinus()))
      return fill.add(solar.mul(irradiance).mul(2.6).mul(diffuse)).mul(0.147)
    }
    const survey =
      maps.survey && !boulder
        ? faceSurvey(maps.survey, p, normalWorld, dist, site.id === 'jungfrau')
        : undefined
    // The survey is a single height per plan position. On a near-vertical
    // wall it can stretch one footprint over a high cliff. Transition
    // towards the local plane there and resolve the rock in three axes.
    const front = smoothstep(0.14, 0.594, normalWorld.y)
    const foundation = survey
      ? normalize(mix(normalWorld, survey.normal, front.mul(0.65).add(0.35)))
      : normalWorld
    const eroded =
      !boulder && joints
        ? strata(
            joints,
            vec3(p.x, p.y.add(p.x.mul(0.22)).sub(p.z.mul(0.094)), p.z)
              .mul(vec3(0.00057, 0.00047, 0.00057))
              .add(warp.mul(0.019)),
            foundation.mul(foundation),
          )
        : undefined
    const faces = smoothstep(0.52, 0.95, foundation.y)
      .oneMinus()
      .mul(smoothstep(30, 139, p.y))
      .mul(smoothstep(44, 136, dist))
    // Retreating snow leaves uneven ribbons in the hollows. Preserve
    // the large planes of a ridge: high-frequency relief must not make
    // the sunlit and lee faces equally bright.
    const runnels =
      !boulder && joints
        ? strata(
            joints,
            vec3(p.x.sub(p.y.mul(0.119)), p.y, p.z.add(p.y.mul(0.14)))
              .mul(vec3(0.00114, 0.00042, 0.00114))
              .add(warp.mul(0.015)),
            foundation.mul(foundation),
          )
        : undefined
    const flutes = faces.mul(smoothstep(575, 1114, p.y).oneMinus())
    const relief =
      eroded && runnels
        ? eroded.gradient
            .mul(faces.mul(3.87))
            .mul(smoothstep(450, 1370, p.y).mul(-0.41).add(1))
            .add(runnels.gradient.mul(vec3(4.42, 0.91, 4.42)).mul(flutes))
        : vec3(0)
    const n = eroded
      ? normalize(foundation.add(relief.sub(foundation.mul(dot(foundation, relief)))))
      : foundation
    const cup = survey?.cup.mul(front.mul(0.69).add(0.31)) ?? float(0)
    const live = source && 'stream' in source ? source.stream : undefined
    const fixed = source && 'color' in source ? source : undefined
    const originalScan = live?.high
    const scan = originalScan
      ? mix(live!.normal, originalScan.normal, originalScan.weight)
      : boulder
        ? (live?.normal ?? texture(fixed?.normal ?? maps.scan!, uv()))
        : undefined
    const patina = boulder && !source ? texture(maps.patina!, uv()) : undefined
    const arm = originalScan
      ? mix(live!.normal.ba, originalScan.arm.rg, originalScan.weight)
      : live
        ? mix(live.third.rg, scan!.ba, live.packed)
        : fixed?.arm
          ? texture(fixed.arm, uv()).rg
          : fixed
            ? scan!.ba
            : undefined
    // The signed luminance band follows the scan UVs. Mips suppress subpixel
    // detail. Fade to the base before the coarse log average can darken it.
    const detailMap = live?.third ?? (fixed?.detail ? texture(fixed.detail, uv()) : undefined)
    const gain = detailMap
      ? detailMap.r.mul(255).sub(128).div(16)
          .mul(smoothstep(6, 24, dist).oneMinus())
          .mul(live?.packed ?? 1).exp2()
      : undefined
    const squared = n.mul(n),
      power = squared.mul(squared)
    const w = power.div(dot(power, vec3(1)).max(0.00001))
    const tiles = originalScan ? tileSet?.map : undefined
    const grain =
      source && joints ? scanGrain(joints, maps.stone, maps.shingle, noise, w, dist, tiles) : undefined
    const outcrop = (!boulder && joints) || sward.slabs
    // The two legacy surveys supply an additional regional normal map.
    // Their layered variant can reuse the packed outcrop at smaller scales.
    const fragment = survey && layers && projected ? outcrop : maps.stone
    const big = strata(
      tiles ?? outcrop,
      p.mul(vec3(0.0023, 0.0035, 0.0023)).add(warp.mul(0.042)),
      w,
      tiles ? 2 : undefined,
    )
    const ribs = strata(
      tiles ?? fragment,
      p.mul(vec3(0.012, 0.029, 0.012)).add(warp.mul(0.035)),
      w,
      tiles ? 0 : undefined,
    )
    const chips = strata(
      tiles ?? fragment,
      p.mul(boulder ? 0.71 : 0.29).add(warp.mul(boulder ? 0.067 : 0.025)),
      w,
      tiles ? 0 : undefined,
    )
    const sheltered =
      (terrain.weathering !== undefined || terrain.snowDrift !== undefined) && !boulder
        ? attribute('shelter', 'float')
        : float(0)
    const runoff = terrain.weathering !== undefined && !boulder ? attribute('runoff', 'float') : float(0)
    const height = p.y.sub(level)
    const contact = detail ? contacts.ao.max(detail.ao) : contacts.ao
    const bankLayer =
      layers && !boulder
        ? bankSurface(
            layers,
            noise,
            site.alpine?.bench?.course?.heading ?? 0,
            p,
            n,
            height,
            runoff,
            sheltered,
            wet,
            contact,
            amounts,
            detailStrength,
          )
        : undefined
    // The optical-depth atlas and optional sediment height both cost
    // fragment slots. When both are active, use the cap's moss sampler on
    // rock seams too, keeping each material within WebGPU's 16 bindings.
    const mat = sharedMoss && (!boulder || foot) ? sharedMoss : maps.moss!
    const moss =
      bankLayer?.moss ??
      (boulder
        ? strata(tiles ?? mat, p.mul(0.56), w, tiles ? 3 : undefined)
        : plane(mat, p.mul(0.48).add(warp.mul(0.07))))
    // Boulder gravel weight is zero. Do not bind a shingle map for it.
    const pebbles = bankLayer?.pebbles ?? (boulder ? chips : plane(maps.shingle, p.mul(0.61)))
    const grass = field(p.xz.mul(0.27).add(fleck.rr.mul(0.13)))
    const near = smoothstep(35, 350, dist).oneMinus()
    const fracture = boulder
      ? strata(
          tiles ?? sward.slabs,
          p.mul(vec3(1.85, 3.11, 1.85)).add(warp.mul(0.176)),
          w,
          tiles ? 2 : undefined,
        )
      : undefined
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
    const cragHabitat = boulder
      ? float(1)
      : smoothstep(0.43, 0.91, n.y)
          .oneMinus()
          .mul(joints ? 0.137 : 0.74)
    const skin = boulder && !source ? sward.turf?.caps(p, n, growth) : undefined
    const turf = (skin?.mass ?? smoothstep(0.93, 1.18, growth))
      .mul(smoothstep(0.24, 1.09, bank))
      .mul(cover)
      .mul(source ? 0.14 : cragHabitat)
    // Capillary darkening follows the actual face, including the vertical
    // sides of stones. Keep the saturated toe narrower than the gravel bar.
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
    const shingle = world.water?.windFetch
      ? mix(
          color('#504b44'),
          color('#827a6b'),
          smoothstep(
            -0.17,
            0.23,
            pebbles.value.sub(0.46).add(fleck.r.sub(0.5).mul(0.88)).add(ledge.g.sub(0.5).mul(0.48)),
          ),
        )
          .mul(saturated.mul(-0.61).add(1))
          .mul(damp.mul(-0.24).add(1))
      : river
        ? vec3(1.25, 1.11, 0.95).mul(palette.rock).mul(saturated.mul(-0.57).add(1))
        : palette.rock.mul(0.87)
    const albedo = live?.color.rgb ?? (fixed ? texture(fixed.color, uv()).rgb : undefined)
    const scanPigment = albedo && gain ? albedo.mul(gain) : albedo
    const surfaceColor = originalScan
      ? mix(scanPigment!, originalScan.color.rgb, originalScan.weight)
      : scanPigment
    const bareRock = surfaceColor
      ? surfaceColor
          .mul(vec3(1.14, 1.34, 1.62))
          .mul(grain?.light ?? 1)
          .mul(damp.mul(-0.43).add(1))
      : mix(rock, shingle, gravel.mul(0.74))
    const floor = mix(bareRock, color('#514639').mul(damp.mul(-0.48).add(1)), humus.mul(0.74))
    const vegetationOrRock = mix(floor, vegetation, turf)
    const snowTint = eroded
      ? mix(color('#8eaec9'), color('#d6e6f3'), smoothstep(-0.14, 0.57, snowShape))
      : mix(color('#a5bfd4'), color('#e5eef9'), smoothstep(-0.22, 0.3, snowShape))
    // Fine debris spreads as the chute flattens. Modulate its margin with
    // the same joints and bedding visible in the supplying cliffs.
    const talus = eroded
      ? smoothstep(
          0.04,
          0.874,
          attribute('scree', 'float').mul(
            rough.mul(1.23).add(ledge.g.sub(0.5).mul(0.86)).add(lamina.mul(0.49)).add(1),
          ),
        )
          .mul(smoothstep(1.33, 19, height))
          .mul(smoothstep(0.37, 0.71, foundation.y))
      : float(0)
    const debris = mix(color('#564d49'), color('#787472'), smoothstep(-0.15, 0.17, lamina.add(joint)))
    const base = eroded ? mix(vegetationOrRock, debris, talus) : vegetationOrRock
    const pigment = mix(base, snowTint, snow)
    const broad = big.gradient.mul(0.96).add(ribs.gradient.mul(1.59))
    const micro = mix(mix(chips.gradient, pebbles.gradient, gravel), moss.gradient, turf)
    const rockGrad =
      source && scan
        ? scanGradient(n, scan.rg, grain?.relative).add(grain?.gradient ?? micro.mul(0.15))
        : scan && fracture
          ? scanGradient(n, scan.rg).add(micro.mul(0.72)).add(fracture.gradient.mul(0.83))
          : broad.mul(turf.mul(-0.65).add(1)).add(micro.mul(1.84))
    const grad = (skin ? mix(rockGrad, skin.gradient, turf) : rockGrad).mul(snow.mul(-0.65).add(1))
    const normal = normalize(n.add(grad.sub(n.mul(dot(n, grad)))))
    const dirt = arm
      ? arm.r.mul(0.59).add(0.41)
      : boulder
        ? smoothstep(-0.24, 0.28, positionLocal.y).mul(0.56).add(0.44)
        : contact.mul(-0.67).add(1)
    const recess = skyAccess
      .mul(eroded ? -1.4 : -0.73)
      .add(1)
      .clamp(0.49, 1.15)
    const occlusion = dirt.mul(recess).mul(cup.mul(-0.31).add(1))
    const ambient = sky
      .mul(0.61)
      .add(horizon.mul(n.y.mul(0.28).add(0.32)))
      .add(color('#393329').mul(n.y.oneMinus()))
    const sunlit = solar.mul(irradiance).mul(2.6)
    const substrate = pigment.mul(source ? 1 : tone.mul(tone)).mul(dirt.mul(0.39).add(0.61))
    // Carry fine sediment onto a stone only where its actual world-space
    // surface touches the terrain. Tilted instances have no common local toe.
    const stain =
      boulder && foot
        ? foot
            .mask(p, field(p.xz.mul(0.74)).r)
            .mul(snow.oneMinus())
            .mul(smoothstep(0.3, 0.88, n.y).mul(-0.74).add(1))
        : undefined
    const pigmentLinear = stain
      ? mix(
          substrate,
          vec3(0.054, 0.043, 0.029).mul(pebbles.value.add(0.45)).mul(damp.mul(-0.46).add(1)),
          stain.mul(0.56),
        ).mul(stain.mul(-0.27).add(1))
      : substrate
    // Preserve triplanar cliff shading and the regional survey outside
    // the valley floor. Thin snow reveals the substrate continuously.
    let bankLight: V3 | undefined
    const blend = smoothstep(0.49, 0.81, n.y).mul(near).mul(snow.oneMinus()).mul(turf.oneMinus())
    if (bankLayer || ((arm || patina) && world.render.passes?.rockBRDF)) {
      const surfaceNormal = bankLayer
        ? normalize(n.add(bankLayer.gradient.sub(n.mul(dot(n, bankLayer.gradient)))))
        : normal
      // The blue channel of the packed patina is scanned roughness. Keep
      // lichen and snow porous where the exposed mineral carries a wet film.
      const exposed = turf.oneMinus().mul(snow.oneMinus())
      // Once submerged the upper water interface belongs to the river
      // shader. Do not reflect the sun off a second water film below it.
      const inAir = river ? smoothstep(-0.035, 0.025, height) : float(1)
      const film = (bankLayer?.damp ?? damp)
        .pow2()
        .mul(exposed)
        .mul(inAir)
        .mul(stain ? stain.mul(-0.64).add(1) : 1)
      const dry = bankLayer
        ? bankLayer.roughness
        : arm
          ? arm.g.clamp(0.25, 0.98)
          : patina!.b.mul(0.68).add(0.24).clamp(0.47, 0.94)
      // The granular riverbank retains more roughness under a film than
      // the polished boulders. Otherwise grazing sun clips entire sandbars.
      const soaked = bankLayer ? dry.mul(0.48).add(0.11) : dry.mul(0.3).add(0.075)
      const roughness = mix(float(0.89), mix(dry, soaked, film), exposed)
      const brdf = physicalSurface({
        normal: surfaceNormal,
        baseColor: bankLayer?.baseColor ?? pigmentLinear,
        metallic: float(0),
        roughness,
        dielectricF0: mix(float(0.041), float(0.02037), film),
      })
      const view = ray.negate()
      // The existing sunlight is calibrated for unit Lambertian albedo.
      const nv = dot(surfaceNormal, view).saturate()
      // Silhouette pixels can see the back of a scanned microfacet. Keep
      // the porous substrate visible where the film turns away from us.
      const visibility = smoothstep(0, 0.28, nv).mul(smoothstep(-0.08, 0.23, dot(n, sun)))
      const glossy = exposed.mul(film.mul(0.64).add(0.12)).mul(visibility).mul(inAir)
      const direct = mix(
        brdf.diffuse.mul(dot(surfaceNormal, sun).saturate()),
        brdf.direct(view, sun).mul(Math.PI),
        glossy,
      ).mul(sunlit)
      const reflectedY = surfaceNormal.y.mul(nv).mul(2).sub(view.y)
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
      const light = direct.add(indirect.mul(occlusion).mul(bankLayer?.ao ?? 1))
      if (!bankLayer)
        return !river || world.render.passes?.waterRefraction ? light : submerged(light, height)
      bankLight = light.mul(contacts.trail(sun).mul(-0.61).add(1)).mul(dirt.mul(0.43).add(0.57))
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
    const bed = pigmentLinear.mul(lambert).add(wetLobe.mul(occlusion))
    const soil =
      !boulder && world.water?.windFetch
        ? bed.mul(contact.mul(-0.47).add(1)).mul(contacts.trail(sun).mul(-0.39).add(1))
        : bed
    const faultLight =
      eroded && runnels
        ? soil.mul(
            eroded.value
              .sub(0.47)
              .mul(2.9)
              .sub(0.081)
              .add(runnels.value.sub(0.46).mul(2.66).mul(flutes))
              .mul(faces)
              .mul(snow.oneMinus())
              .add(1)
              .clamp(0.33, 1.54),
          )
        : soil
    const mineralLight = bankLight ? mix(faultLight, bankLight, blend) : faultLight
    let surface = boulder ? soil : sward.ground(mineralLight, n, snow, occlusion)
    if (!boulder && site.alpine?.woodland) {
      // Beyond separate crowns the dark, punctured canopy closes optically.
      // Keep bare gullies and wind-scoured, high scree outside the grass belt.
      const fitness = attribute('treeHabitat', 'float')
      const breakup = macro.r.sub(0.5).mul(0.53).add(ledge.r.sub(0.5).mul(0.27))
      const steep = smoothstep(0.712, 0.938, n.y.add(breakup.mul(0.35)))
      const exposed = smoothstep(-790, -168, above.add(breakup.mul(790)))
      const meadow = steep.mul(exposed.oneMinus()).mul(talus.oneMinus())
      const adapted = surface.mul(mix(vec3(1), vec3(0.67, 0.94, 0.84), smoothstep(34, 255, dist)))
      const ground = mix(mineralLight, adapted, meadow)
      const canopy = smoothstep(0.02, 0.86, fitness.add(breakup.mul(0.35))).mul(cover)
      const tips = field(p.xz.mul(0.00121).add(ledge.rr.mul(0.061))).gb
      const crown = smoothstep(0.02, 0.74, fitness.add(tips.x.sub(0.53).mul(0.79)))
      const needleBed = vec3(0.13, 0.265, 0.24).mul(tips.y.mul(1.21).add(0.48))
      const floor = mix(vec3(1), needleBed, canopy.max(crown.mul(cover)).mul(snow.oneMinus()))
      surface = ground.mul(floor)
    }
    if (!boulder && site.alpine?.trail) {
      const wear = attribute('trailWear', 'float')
      const grain = pebbles.value.sub(0.46).mul(1.18).add(fleck.r.sub(0.5).mul(0.43))
      const dust = mix(color('#604f3e'), color('#a5906e'), smoothstep(-0.129, 0.154, grain))
      const tread = dust.mul(lambert).mul(groundTone).mul(occlusion)
      surface = mix(
        surface,
        tread,
        smoothstep(0.06, 0.88, wear.add(grain.mul(1.51)).add(ledge.r.sub(0.5).mul(1.35)))
          .mul(wear.mul(2.75).saturate())
          .mul(snow.oneMinus()),
      )
    }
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
    ready: Promise.all([photos.ready, sward.ready, layers?.ready, tileSet?.ready]).then(() => {}),
    setContacts(data: Pick<Geometry, 'rocks' | 'plants' | 'terrain'>) {
      foot?.set(data.terrain)
      // Live turf owns the herb shadows. A permanent print would darken
      // the mineral surface even after the author sets coverage to zero.
      const fixed = sward.turf ? { rocks: data.rocks, plants: [] } : data
      contacts.set(fixed)
    },
    dispose() {
      coats?.dispose()
      foot?.dispose()
      layers?.dispose()
      tileSet?.dispose()
      joints?.dispose()
      photos.dispose()
      contacts.dispose()
    },
    update(frame: Frame) {
      const weights = frame.materialLayers
      amounts.value.set(weights.rock, weights.gravel, weights.sand, weights.lichen)
      detailStrength.value = weights.detail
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
