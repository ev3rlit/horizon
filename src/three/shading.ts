import type { ViewCamera } from '../../packages/scene/src/camera'
import {coastAtlas,type Block} from './coast/atlas'
import {daylight} from './coast/light'
import {minerals} from './coast/minerals'
import {spindrift} from './coast/spindrift'
import {breakerMap} from './coast/breakers'
import {waveField} from './coast/swell'
import {ocean} from './coast/ocean'
import { lakeWaves } from './lake'
import { needleSpray } from './spruce'
import { gravelMaterial } from './gravel-material'
import { SurfaceMaterial } from './surface-buffer'
import { currentSlopes, riverFlow } from './river-flow'
import {
  riverOptics,
  riverCoverage,
  riverRipples,
  waterFresnel,
  waterTransmittance,
  type RiverSource,
} from './river-optics'
import { grassMaterial } from './grass-material'
import { alpineSurface, type ScanMaps } from './alpine'
import { SubmissionShadow } from './contact'
import { surveyPosition } from './survey-position'
import { highlandWeather } from './weather'
import { desert } from './desert'
import { tundra } from './tundra'
import { pigmentNodes } from './pigments'
import * as T from 'three/webgpu'
import {
  attribute,
  Fn,
  cameraPosition,
  cameraWorldMatrix,
  color,
  dot,
  exp,
  float,
  max,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  positionLocal,
  uv,
  pow,
  reflector,
  screenUV,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { World } from '../../packages/engine/src/world'
import { rad, type Frame } from '../../packages/engine/src/time'

type RGB = T.Node<'vec3'>
type Scalar = T.Node<'float'>

export function shading(
  world: World,
  noise: T.Texture,
  light: T.DirectionalLight,
  near?: T.DirectionalLight,
  turfSun?: T.DirectionalLight,
  compute?: T.WebGPURenderer,
  riverSource?: RiverSource,
) {
  const flowSetting = uniform(new T.Vector4()),
    shoreDepth = uniform(0),
    extinction = uniform(new T.Vector3()),
    turbidity = uniform(0)
  const sun = uniform(new T.Vector3()),
    drift = uniform(0),
    time = uniform(0),
    windSpeed = uniform(0),
    haze = uniform(1),
    clouds = uniform(0.5)
  const env = world.environment
  const palette = pigmentNodes()
  const sky = color(env.zenith),
    horizon = color(env.horizon),
    solar = color(env.sun)
  // Only the procedural fields need absolute coordinates. View vectors
  // and distances use the same local origin as the projection.
  const origin = uniform(new T.Vector3())
  const samplePosition = world.terrain.weathering === undefined ? positionWorld : surveyPosition()
  const p = samplePosition.add(origin)
  const absoluteEye = cameraPosition.add(origin)
  const delta = positionWorld.sub(cameraPosition),
    parallel = world.projection?.kind === 'orthographic',
    ray = parallel ? cameraWorldMatrix.mul(vec4(0, 0, -1, 0)).xyz : normalize(delta),
    distance = parallel ? dot(delta, ray).max(0) : delta.length()
  const mu = dot(ray, sun).saturate()
  const glow = solar.mul(pow(mu, 9).mul(0.35).add(pow(mu, 70).mul(0.95)))
  const scatter = horizon.mul(0.76).add(glow.mul(0.9))
  const heading =
    world.terrain.profile === 'desert' ? rad(world.terrain.elevation!.dunes!.heading) : undefined
  const breeze =
    heading === undefined ? vec3(1, 0, 0.36) : vec3(Math.sin(heading), 0, -Math.cos(heading))
  // Sampling at q - velocity * t moves a weather feature downwind.
  const wind = heading === undefined ? vec2(drift, drift.mul(0.3)) : breeze.xz.mul(drift.negate())
  const passes = world.render.passes
  const shade = passes?.shadows === false ? undefined : new SubmissionShadow(light)
  // The shadow output is scalar for opaque casters (Three r187).
  const fine = near ? new SubmissionShadow(near) : undefined
  const coarse = shade ? (shade as unknown as Scalar) : float(1)
  const visibility = fine
    ? coarse.min(mix(fine as unknown as Scalar, float(1), smoothstep(87, 151, distance)))
    : coarse
  const field = (uv: T.Node<'vec2'>) => texture(noise, uv)
  const weather =
    world.terrain.elevation && passes?.volume !== false
      ? highlandWeather(
          world,
          noise,
          absoluteEye,
          p,
          ray,
          distance,
          sun,
          mu,
          wind,
          clouds,
          haze,
          origin,
          compute,
        )
      : undefined
  const localSun = turfSun ? new SubmissionShadow(turfSun) : undefined
  const attenuation = localSun
    ? mix(localSun as unknown as Scalar, float(1), smoothstep(3.65, 6.75, distance))
    : float(1)
  const allShadows = localSun ? visibility.min(attenuation) : visibility
  const sunlight = weather?.sunlight(p)
  const illumination = sunlight ? allShadows.mul(sunlight) : allShadows
  // Only the near vegetation map can filter light into the sward.
  // Rock, terrain and cloud shadows must still extinguish that light.
  const throughGrass = visibility
    .sub(allShadows)
    .max(0)
    .mul(sunlight ?? 1)
  const grass = world.terrain.elevation?.alpine
    ? grassMaterial(
        world,
        noise,
        p,
        ray,
        distance,
        sun,
        illumination,
        throughGrass,
        allShadows,
        wind,
        haze,
        palette,
        compute,
      )
    : undefined
  const mountain = grass
    ? alpineSurface(world, noise, p, ray, distance, sun, illumination, palette, grass)
    : undefined
  const surfaceLayer =
    world.terrain.profile === 'desert'
      ? desert(world, noise, p, ray, sun, illumination, palette)
      : world.terrain.profile === 'tundra'
        ? (mountain ?? tundra(world, noise, p, ray, sun, illumination, palette))
        : undefined
  function atmospheric(base: RGB) {
    if (passes?.atmosphere === false) return base
    if (weather) return weather.atmosphere(base)
    const low = exp(max(p.y, 0).mul(-0.0037))
    const mist = field(p.xz.add(wind).mul(0.00019)).r
    const optical = distance.mul(haze).mul(float(0.000061).add(low.mul(mist).mul(0.00031)))
    // Three midpoint samples approximate the density integral along a finite view ray.
    let bank: Scalar = float(0)
    for (const t of [1 / 6, 0.5, 5 / 6]) {
      const q = mix(absoluteEye, p, t)
      const uv = q.xz.add(wind).mul(0.00023)
      const f = field(uv)
        .r.mul(0.74)
        .add(field(uv.mul(3.7)).r.mul(0.26))
      const layer = exp(q.y.sub(140).add(f.sub(0.5).mul(120)).abs().mul(-0.011))
      bank = bank.add(layer.mul(smoothstep(0.38, 0.73, f)))
    }
    const opticalBank = bank
      .mul(0.27)
      .mul(haze)
      .mul(smoothstep(0, 3200, distance))
    const transmittance = exp(optical.add(opticalBank).negate())
    return mix(scatter, base, transmittance)
  }
  const edge = screenUV.sub(0.5).length()
  const falloff = float(1).sub(smoothstep(0.26, 0.82, edge).mul(0.31))
  function material(
    kind: ConstructorParameters<typeof SurfaceMaterial>[0],
    node: RGB,
    opacity: Scalar = float(1),
  ) {
    const mat = new SurfaceMaterial(kind, allShadows)
    // Shadow casters are opaque. Keeping this graph out of colorNode prevents
    // the depth-only pass from sampling its own depth texture for alpha.
    mat.fragmentNode = vec4(node.mul(falloff), opacity)
    return mat
  }
  const coast=world.terrain.profile==='coast'?marine():undefined
  function marine(){
    const atlas=coastAtlas(world,compute)
    const input={world,noise,palette,p,ray,sun,shadow:illumination,distance,time,drift,haze,clouds,chop:flowSetting.w,shore:shoreDepth,extinction}
    const day=daylight(input)
    const sea=world.render.coast?.surf===false?undefined:waveField(world.seed)
    const breakers=sea?breakerMap(world.water!.level):undefined
    const ground=minerals(input,atlas,day)
    return {
      spray:()=>breakers&&riverSource?spindrift(input,day,breakers,riverSource):undefined,
      breakers,details:atlas.details,ready:atlas.ready,
      update:(t:number)=>sea?.update(t),
      dispose(){breakers?.dispose();sea?.dispose();atlas.dispose()},
      sky:day.sky,land:ground.land,
      ocean:()=>ocean(input,day,mirror,riverSource,falloff,sea,breakers),
      stone:(id?:Block)=>{
        const m=material('stone',ground.stone(id))
        m.side=T.DoubleSide
        return m
      },
      pebble:()=>material('stone',ground.pebble()),
      columns:()=>material('stone',ground.columns()),
    }
  }
  function dome() {
    if(coast){
      const sky=material('sky',coast.sky())
      sky.side=T.BackSide
      sky.depthWrite=false
      return sky
    }
    const elevation = ray.y.max(0.005)
    const gradient = mix(horizon, sky, float(1).sub(exp(elevation.mul(-4))))
    const uv = ray.xz.div(elevation.add(0.041)).mul(0.105).add(wind.mul(0.000035))
    const curl = field(uv.mul(0.56)).rg.mul(0.027)
    const density = field(uv.add(curl))
      .r.mul(0.68)
      .add(field(uv.mul(3.7)).r.mul(0.22))
      .add(field(uv.mul(12)).r.mul(0.1))
    const edge = float(0.696).sub(clouds.mul(0.49))
    const cover = smoothstep(edge, edge.add(0.13), density)
      .mul(smoothstep(0.005, 0.13, elevation))
      .mul(smoothstep(0, 0.12, clouds))
    const silver = float(1).sub(smoothstep(edge.add(0.05), edge.add(0.24), density))
    const cloudLight = mix(sky.mul(0.8), horizon.mul(1.25), silver).add(glow.mul(1.54))
    const disc = solar.mul(smoothstep(0.99991, 0.99996, mu).mul(17).add(pow(mu, 700).mul(2.45)))
    const m = material(
      'sky',
      weather ? weather.dome() : mix(gradient.add(glow).add(disc), cloudLight, cover),
    )
    m.side = T.BackSide
    m.depthWrite = false
    return m
  }
  const projected = p.xz.add(vec2(p.y.mul(0.41), p.y.mul(0.83)))
  const macro = field(projected.mul(0.00052)).r
  const detail = field(projected.mul(0.0043))
  const grain = field(projected.mul(0.031))
  const breakup = macro.mul(0.6).add(detail.r.mul(0.27)).add(grain.r.mul(0.13))
  const n = normalize(
    normalWorld.add(vec3(detail.g.sub(0.5), grain.r.sub(0.5), detail.b.sub(0.5)).mul(0.47)),
  )
  function lighting(albedo: RGB, normal: RGB, shine: number) {
    const diffuse = dot(normal, sun).saturate()
    const spec = pow(dot(normal, normalize(sun.sub(ray))).saturate(), 32).mul(shine)
    const ambient = horizon.mul(normal.y.mul(0.245).add(0.25)).add(sky.mul(0.35))
    const direct = solar.mul(visibility).mul(3.15)
    return atmospheric(albedo.mul(ambient.add(direct.mul(diffuse))).add(direct.mul(spec)))
  }
  const gravel =
    passes?.layeredMaterials && passes.gravelRelief && mountain && world.water
      ? gravelMaterial(
          world.water.level,
          p,
          ray,
          sun,
          illumination,
          solar.rgb,
          sky.rgb,
          horizon.rgb,
          passes.compactAlpine,
        )
      : undefined
  function land() {
    if(coast)return material('land',coast.land())
    if (surfaceLayer) return material('land', atmospheric(surfaceLayer.ground(false)))
    const t = world.terrain
    const altitude = p.y.add(breakup.sub(0.46).mul(970)).sub(t.snowLine)
    const snow = smoothstep(0.58, 0.82, n.y.add(altitude.mul(0.00055)).add(grain.g.sub(0.5).mul(0.23)))
    const strata = p.y.mul(0.095).add(macro.mul(13)).sin().mul(0.076).add(1)
    const factor = t.profile === 'alpine' ? snow : smoothstep(-200, 850, altitude).mul(0.56)
    const base = mix(palette.rock, palette.high, factor)
    const slope = smoothstep(0.1, 0.85, normalWorld.y)
    const crevices = smoothstep(0.19, 0.6, detail.r.add(grain.g.sub(0.5).mul(0.34)))
    const tint = crevices.mul(0.57).add(0.6).mul(slope.mul(0.45).add(0.65))
    const albedo = base.mul(strata).mul(breakup.mul(1.78).add(0.07)).mul(tint)
    if (world.rocks?.length) {
      const gravel = field(projected.mul(0.153))
      const grit = field(projected.mul(0.657))
      const near = smoothstep(20, 140, distance).oneMinus()
      const tone = gravel.g.mul(0.43).add(grit.r.mul(0.88)).add(grit.b.mul(0.36)).add(0.17)
      const micro = vec3(gravel.b.sub(0.5), grit.r.sub(0.5), grit.g.sub(0.5)).mul(0.4).mul(near)
      return material(
        'land',
        lighting(albedo.mul(mix(float(1), tone, near)), normalize(n.add(micro)), 0.033),
      )
    }
    return material('land', lighting(albedo, n, 0.042))
  }
  function stone(scan?: ScanMaps) {
    if (scan && mountain) return material('stone', atmospheric(mountain.ground(true, scan)))
    if (surfaceLayer) return material('stone', atmospheric(surfaceLayer.ground(true)))
    const grit = field(projected.mul(0.46))
    const chips = field(projected.mul(0.17)).r
    const patina = field(projected.mul(0.022)).r
    const moss = smoothstep(0.38, 0.73, patina.add(chips.mul(0.2))).mul(smoothstep(0.2, 0.81, n.y))
    const rock = mix(palette.rock, color('#878469'), moss.mul(0.55))
    const facets = smoothstep(0.28, 0.66, chips.add(grit.r.mul(0.27)))
    const tint = facets
      .mul(0.42)
      .add(grit.g.mul(0.46))
      .add(grit.b.mul(0.27))
      .add(detail.r.mul(0.42))
      .add(0.25)
    const surface = normalize(n.add(vec3(chips.sub(0.5), grit.g.sub(0.5), grit.r.sub(0.5)).mul(0.63)))
    return material('stone', lighting(rock.mul(tint), surface, 0.045))
  }
  const spray = world.terrain.elevation?.alpine?.woodland ? needleSpray() : undefined
  function spruce() {
    const texel = texture(spray!, uv()).bias(float(-1.31))
    const alpha = smoothstep(0.105, 0.64, texel.a)

    const access = attribute('skyAccess', 'float')
    const tone = attribute('needleTone', 'float')
    const pigment = mix(color('#1d3530'), color('#5e713b'), tone)
    const branch = mix(color('#47332a'), pigment, smoothstep(-0.1, 0.12, access))
    const needles = branch.mul(access.max(0.37).pow2()).mul(texel.r.mul(1.63).add(0.46))
    const wrap = dot(normalWorld, sun).mul(0.64).add(0.43).max(0.065)
    const direct = solar.mul(illumination).mul(wrap.mul(1.57))
    const ambient = sky.mul(0.52).add(horizon.mul(0.43))
    // Subpixel boughs share light with the shaded interior of the
    // stand. Individual backlit facets should not read as glints on rock.
    const closure = smoothstep(630, 2450, distance)
    const crown = pigment
      .mul(access.max(0.46))
      .mul(0.61)
      .mul(ambient.add(solar.mul(illumination).mul(0.42)))
    const tint = atmospheric(mix(needles.mul(direct.add(ambient)), crown, closure)).mul(falloff)
    const m = new SurfaceMaterial('plant', allShadows)
    m.alphaToCoverage = true
    m.maskShadowNode = texel.a.greaterThan(0.265)
    m.fragmentNode = Fn(() => {
      const output = vec4(tint, alpha).toVar()
      alpha.lessThan(0.15).discard()
      return output
    })()
    m.side = m.shadowSide = T.DoubleSide
    return m
  }
  function leaves() {
    const blade = uv()
    const alpine = !!world.terrain.elevation?.alpine
    const top = alpine ? blade.y.saturate() : blade.y
    const pale = smoothstep(1.2, 1.6, blade.x)
    const patch = field(p.xz.mul(0.022))
    const coastal = world.terrain.elevation?.dunes
    const green = mix(
      color(coastal ? '#514d3b' : '#38491a'),
      color(coastal ? '#afa178' : '#97823f'),
      smoothstep(0.18, 0.77, blade.x.mul(0.42).add(patch.r.mul(0.58))),
    )
    let albedo = mix(green.mul(top.mul(0.82).add(0.06)), color('#bcbca0'), pale)
    if (alpine) {
      const leaf = smoothstep(1.997, 2, blade.x)
      const seed = smoothstep(3, 3.1, blade.x)
      const grove = field(p.xz.mul(0.0047)).r
      const height = smoothstep(0.01, 0.81, top)
      const heat = patch.r.mul(0.51).add(grove.mul(0.38)).add(blade.x.fract().mul(0.11))
      const warm = mix(palette.high, color('#b1a04b'), smoothstep(0.533, 0.786, heat).mul(0.64))
      const grass = mix(
        color('#203418'),
        warm,
        smoothstep(0.285, 0.82, heat.add(blade.x.fract().mul(0.158))),
      )
      const herbs = mix(
        color('#193820'),
        color('#6c8736'),
        smoothstep(0.25, 0.94, blade.x.fract().mul(0.47).add(patch.r.mul(0.61))),
      )
      const clump = mix(grass, herbs, leaf).mul(height.mul(0.79).add(0.184))
      albedo = mix(mix(clump, color('#d6d2b0'), pale.mul(leaf.oneMinus())), color('#c7b36d'), seed)
    }
    const backlight = pow(mu, 6).mul(0.35)
    const transmission = normalWorld.dot(sun).abs().mul(0.39).add(0.43).add(backlight)
    const ambient = horizon.mul(alpine ? 0.7 : 0.56).add(sky.mul(0.57))
    const lit = albedo.mul(
      ambient.add(
        solar
          .mul(illumination)
          .mul(transmission)
          .mul(coastal ? 1.65 : alpine ? 1.75 : 2.18),
      ),
    )
    const tint =
      passes?.atmosphere === false ? lit : mix(scatter, lit, exp(distance.mul(haze).mul(-0.00019)))
    const m = material('plant', tint)
    m.side = T.DoubleSide
    const local = positionLocal.add(origin)
    const gust = texture(noise, local.xz.add(wind.mul(0.47)).mul(0.021))
      .level(float(0))
      .r.sub(0.5)
    const flicker = local.x.mul(2.8).add(local.z.mul(1.75)).add(drift.mul(0.84)).sin()
    const amplitude = gust
      .mul(0.9)
      .add(flicker.mul(0.16))
      .add(0.25)
      .mul(windSpeed.mul(0.071).clamp(-1, 1))
    const shift = breeze
      .mul(amplitude)
      .mul(top.mul(top))
      .mul(alpine ? 0.13 : 0.24)
    if (grass?.turf) {
      // Authoring a sedge or cotton grove does not bypass the waterline,
      // frost, mineral seams or the present thickness of the moss bed.
      const root = attribute('stemRoot', 'vec4')
      const profile = grass.turf.coverField(root.xyz, root.w)
      // A hand-authored seed head follows the same screen-space horizon
      // as the last generated stand, even when viewed from directly above.
      const fade = smoothstep(grass.reach.z.mul(0.59), grass.reach.z, profile.distance).oneMinus()
      const sprout = smoothstep(0.078, 0.78, profile.mass)
        .mul(profile.pasture.mul(0.41).add(0.59))
        .mul(fade)
      const pivot = root.xyz.sub(origin)
      const offset = positionLocal.sub(pivot).add(shift)
      m.positionNode = pivot.add(offset.mul(sprout)).add(vec3(0, profile.lift.mul(0.75), 0))
    } else m.positionNode = positionLocal.add(shift)
    return m
  }
  function metal(hex: string) {
    const plate = projected.mul(vec2(0.12, 0.035)).fract()
    const seam = plate.x.min(plate.y).smoothstep(0, 0.065)
    const panel = detail.g.mul(0.2).add(breakup).add(0.25).mul(seam.mul(0.38).add(0.62))
    const base = color(hex).mul(panel).mul(1.6)
    return material('metal', lighting(base, normalWorld, 0.36))
  }
  const flow = riverFlow(world)
  const mirror =
    world.water && passes?.reflections !== false
      ? reflector({ resolutionScale: 0.5, bounces: false, generateMipmaps: !!world.water.windFetch || !!coast })
      : undefined
  function water() {
    if (!world.water) return
    if (mirror) mirror.reflector.updateBeforeType = 'render'
    if(coast)return coast.ocean()
    if (surfaceLayer) {
      const bed = attribute('bedHeight', 'float')
      const bedDepth = float(world.water.level).sub(bed).max(0)
      // Heading is the direction of travel clockwise from north. Evaluate
      // noise upstream of each point, in a basis aligned with the current.
      const along = flowSetting.xy
      const across = vec2(along.y.negate(), along.x)
      const stream = vec2(dot(p.xz, along), dot(p.xz, across))
      const current = vec2(time.mul(flowSetting.z), 0)
      const drift = field(p.xz.mul(0.00064)).rg.sub(0.5)
      const swirl = field(stream.add(current).mul(vec2(0.004, 0.0022)).add(drift.mul(0.011)))
      const rapids = field(
        stream.add(current.mul(0.81)).mul(vec2(0.017, 0.0071)).add(swirl.rg.mul(0.0036)),
      )
      const small = field(
        stream.add(current.mul(1.14)).mul(vec2(0.064, 0.025)).add(rapids.rr.mul(0.004)),
      )
      const chop = flowSetting.w
      const river = mountain && world.water.shoreDepth !== undefined
      const local = flow?.sample(p.xz, along, across, flowSetting.z)
      const contactWake = river ? mountain.wake(along).mul(flowSetting.z.abs().min(1)) : float(0)
      const wake = local
        ? local.wake.max(contactWake.mul(local.influence.mul(-0.83).add(1)))
        : contactWake
      const capillary = field(
        stream.add(current.mul(0.91)).mul(vec2(0.34, 0.097)).add(small.gb.mul(0.016)),
      )
      const swell = swirl.gb.sub(0.5).mul(0.69).add(rapids.gb.sub(0.5)).add(small.gb.sub(0.5).mul(0.47))
      const rough = river ? swell.add(capillary.gb.sub(0.5).mul(wake.mul(0.91).add(0.83))) : swell
      const wave = (
        local
          ? currentSlopes(noise, stream, local.advection, flowSetting.z, time, wake)
              .mul(local.advection.length().min(1.5).mul(0.33).add(0.72))
              .mul(wake.mul(0.81).add(1))
              .add(rough.mul(0.31))
          : riverSource
            ? rough
                .mul(0.75)
                .add(
                  riverRipples(stream.add(current), time, small.r.add(rapids.g))
                    .mul(vec2(6.5, 10.4))
                    .mul(wake.mul(1.03).add(0.92)),
                )
            : rough
      ).mul(chop)
      const lake = world.water.windFetch
        ? lakeWaves(noise, p.xz, time, windSpeed, chop, world.water.windFetch, bedDepth)
        : undefined
      const ripple = lake?.slope ?? along.mul(wave.x.mul(0.153)).add(across.mul(wave.y.mul(0.096)))
      const normal = normalize(vec3(ripple.x, 1, ripple.y))
      const optics = riverSource ? riverOptics(riverSource, ray, normal, bedDepth) : undefined
      const depth = optics?.depth ?? bedDepth
      const shallow = smoothstep(0.02, 1.8, depth).oneMinus()
      const facing = dot(normal, ray.negate()).saturate()
      const nlight = dot(normal, normalize(sun.sub(ray))).saturate()
      const sparkle = pow(nlight, 310).mul(3.75).add(pow(nlight, 31).mul(0.34))
      const tint = palette.water
      const bright = tint.mul(1.26).add(horizon.mul(0.124))
      const dark = tint.mul(0.39)
      let wet = mix(bright, dark, shallow).mul(swirl.r.mul(0.63).add(0.68))
      if (world.water.sediment) {
        // An advected extinction field approximates mineral suspension.
        // Limit the oblique path to avoid infinite attenuation at grazing angles.
        const flow = stream.add(current.mul(0.77))
        const heave = field(flow.mul(vec2(0.00049, 0.00071)))
        const carries = field(flow.mul(vec2(0.00043, 0.0024)).add(heave.rr.sub(0.5).mul(0.26)))
        const streak = field(
          flow.mul(vec2(0.00127, 0.0089)).add(carries.rr.sub(0.5).mul(0.34)).add(swirl.rr.mul(0.031)),
        )
        const fraction = smoothstep(0.382, 0.673, carries.r.mul(0.6).add(streak.r.mul(0.4)))
        const optical = depth.div(facing.max(0.24)).mul(fraction.mul(0.95).add(0.05)).mul(turbidity)
        const silt = palette.sediment.mul(streak.r.mul(0.75).add(0.49))
        wet = mix(wet, silt, exp(optical.negate()).oneMinus())
      }
      const foam = smoothstep(0.53, 0.74, rapids.r.mul(0.6).add(small.r.mul(0.4))).mul(
        smoothstep(0.03, 0.68, depth).oneMinus(),
      )
      const bedColor = mix(wet, horizon.mul(0.79), foam).mul(illumination.mul(0.88).add(0.54))
      const distortion = lake
        ? vec2(dot(ripple, vec2(ray.z, ray.x.negate())).mul(0.22), dot(ripple, ray.xz).mul(0.83))
        : wave.mul(vec2(0.023, 0.079)).add(drift.mul(chop.mul(0.017)))
      if (mirror) {
        if (lake) mirror.levelNode = lake.blur
        const bend = river && !lake ? vec2(0.61, 0.54).mul(wake.mul(-0.55).add(1)) : vec2(1)
        mirror.uvNode = screenUV.flipX().add(distortion.mul(bend).mul(smoothstep(0, 0.31, depth)))
      }
      const reflected = mirror ? mirror.rgb : horizon
      const reflection = mix(
        reflected,
        horizon.mul(0.79),
        float(world.terrain.elevation?.alpine ? 0.079 : 0.29)
          .add(swirl.r.mul(0.11))
          .mul(chop),
      )
      if (river) {
        // Water is the last layer over the real shaded stones and bed.
        // Blend reflected light, suspended sediment and broken whitewater
        // in linear HDR. Leave the remaining fraction to the framebuffer.
        const coverage = riverCoverage(noise, p.xz, depth, shoreDepth, !!optics)
        const eddy = field(stream.add(current).mul(vec2(0.38, 0.67)).add(capillary.gb.mul(0.018)))
        const aeration = smoothstep(
          0.58,
          0.8,
          small.g.mul(0.21).add(capillary.g.mul(0.35)).add(eddy.b.mul(0.44)),
        )
        const froth = wake
          .mul(local ? 0.91 : 0.52)
          .add(foam.mul(0.14))
          .saturate()
          .mul(aeration)
          .mul(smoothstep(0, 0.09, depth))
          .mul(chop.min(1))
        if (optics) {
          // Opaque color already includes the aerial perspective and lens
          // falloff. Apply both only to light contributed by the interface.
          const scatter = atmospheric(
            lake
              ? tint.mul(lake.colour).mul(illumination.mul(0.91).add(0.36))
              : mix(tint, wet, float(0.32)).mul(illumination.mul(0.68).add(0.47)),
          ).mul(falloff)
          const through = mix(scatter, optics.transmitted, waterTransmittance(optics.path, extinction))
          const reflected = atmospheric(reflection).mul(falloff)
          const resolved = lake ? facing.pow2().add(lake.variance.pow2()).sqrt().min(1) : facing
          const surface = mix(through, reflected, waterFresnel(resolved)).add(
            solar.mul(illumination).mul(sparkle).mul(falloff),
          )
          const foamLight = horizon.mul(illumination.mul(0.52).add(0.51)).mul(falloff)
          const water = new SurfaceMaterial('water')
          water.fragmentNode = vec4(mix(surface, foamLight, froth), coverage)
          // Write straight color and coverage separately. The graph composites
          // them against the same resolved HDR image before bloom.
          water.blending = T.NoBlending
          water.depthTest = false
          water.depthWrite = false
          return water
        }
        const film = pow(facing.oneMinus(), 4.5).mul(0.84).add(0.029).mul(wake.mul(-0.44).add(1))
        const suspension = smoothstep(0.09, 1.45, depth).mul(wake.mul(-0.56).add(1)).mul(0.76)
        const scatter = mix(wet.mul(illumination.mul(0.68).add(0.47)), reflection, film)
        const alpha = mix(film, float(1), suspension)
        const reflectedLight = mix(reflection.mul(film), scatter, suspension)
        const opacity = mix(alpha, float(1), froth)
        const radiance = mix(
          reflectedLight.add(solar.mul(illumination).mul(sparkle)),
          horizon.mul(illumination.mul(0.52).add(0.51)),
          froth,
        )
        const water = material('water', atmospheric(radiance.div(opacity)), opacity.mul(coverage))
        water.transparent = true
        water.depthWrite = false
        return water
      }
      const fresnel = pow(facing.oneMinus(), 3)
        .mul(chop.mul(-0.34).add(0.88))
        .add(0.105)
        .mul(shallow.mul(chop.min(1).mul(-0.4)).add(1))
      let surface = mix(bedColor, reflection, fresnel)
      if (mountain) {
        const path = depth.div(facing.max(0.32))
        const transmission = exp(path.mul(-2.47))
        const through = mountain.riverbed(ripple.mul(depth).mul(0.62))
        const subsurface = mix(wet.mul(illumination.mul(0.68).add(0.47)), through, transmission)
        const film = pow(facing.oneMinus(), 4.65).mul(0.89).add(0.037)
        const current = mix(subsurface, reflection, film)
        const flake = smoothstep(0.35, 0.69, small.g.mul(0.4).add(small.r.mul(0.6)))
        const scum = foam.mul(flake).mul(smoothstep(0.028, 0.22, depth))
        surface = mix(current, horizon.mul(illumination.mul(0.46).add(0.65)), scum.mul(0.61))
      }
      const light = solar.mul(illumination).mul(sparkle)
      const radiance = atmospheric(surface.add(light))
      if (world.water.shoreDepth === undefined) return material('water', radiance)
      // Draw the one horizontal water sheet after the opaque bed. At a
      // shoreline the exact triangle depth is zero, so a static subpixel
      // bed profile can break up its straight edges without extending
      // the water up onto dry ground. Mipmaps filter both scales at range.
      const relief = field(p.xz.mul(0.039))
      const grit = field(p.xz.mul(0.258))
      const bank = grit.g.mul(0.32).add(relief.g.mul(0.26)).add(relief.r.mul(0.42))
      const start = smoothstep(0.18, 0.82, bank).mul(0.77)
      const scale = depth.div(shoreDepth.max(0.000001))
      const opacity = shoreDepth
        .greaterThan(0)
        .select(smoothstep(start, start.add(0.23), scale), float(1))
      const film = material('water', radiance, opacity)
      film.transparent = true
      film.depthWrite = false
      return film
    }
    const chop = field(p.xz.add(wind.mul(0.16)).mul(vec2(0.00079, 0.0037))).gb.sub(0.5)
    const wave = field(p.xz.sub(wind.mul(0.06)).mul(vec2(0.003, 0.009)))
      .rg.sub(0.5)
      .add(chop)
    if (mirror) mirror.uvNode = screenUV.flipX().add(wave.mul(vec2(0.009, 0.036)))
    const fresnel = pow(ray.y.negate().saturate().oneMinus(), 4).mul(0.55).add(0.09)
    const glint = pow(
      dot(normalize(vec3(wave.x.mul(0.17), 1, wave.y.mul(0.24))), normalize(sun.sub(ray))).saturate(),
      460,
    )
    const base = palette.water.mul(visibility.mul(0.65).add(0.44))
    return material(
      'water',
      mix(atmospheric(base), mirror ? mirror.rgb : horizon, fresnel).add(
        solar.mul(glint).mul(visibility).mul(3),
      ),
    )
  }
  return {
    dome,
    coast,
    flow,
    land,
    metal,
    stone,
    leaves,
    spruce,
    water,
    mirror,
    grass,
    coats: mountain?.coats,
    signal: () => material('signal', atmospheric(color(world.architecture.signal).mul(3.2))),
    gravel: gravel && {
      heights: gravel.heights,
      create() {
        const mat = material('land', atmospheric(gravel.radiance))
        mat.positionNode = mat.castShadowPositionNode = gravel.position
        return mat
      },
    },
    ready: coast?coast.ready.then(()=>{}): gravel
      ? Promise.all([surfaceLayer?.ready, gravel.ready]).then(() => {})
      : surfaceLayer?.ready,
    setContacts: surfaceLayer?.setContacts,
    update(frame: Frame, offset: T.Vector3, camera: ViewCamera) {
      coast?.update(frame.t)
      gravel?.update(frame)
      palette.update(frame.pigments)
      surfaceLayer?.update(frame)
      grass?.update(frame)
      origin.value.copy(offset)
      sun.value.set(...frame.sun)
      windSpeed.value = frame.environment.wind
      time.value = frame.t
      drift.value = frame.drift
      haze.value = frame.environment.haze
      clouds.value = frame.environment.clouds
      weather?.update(frame, camera)
      const heading = (frame.current.heading * Math.PI) / 180
      flowSetting.value.set(-Math.sin(heading), Math.cos(heading), frame.current.speed, frame.ripples)
      turbidity.value = frame.sediment
      shoreDepth.value = frame.shoreDepth
      extinction.value.fromArray(frame.extinction)
    },
    dispose() {
      coast?.dispose()
      spray?.dispose()
      gravel?.dispose()
      flow?.dispose()
      weather?.dispose()
      surfaceLayer?.dispose()
      grass?.dispose()
      mirror?.dispose()
      shade?.dispose()
      fine?.dispose()
      localSun?.dispose()
    },
  }
}
