import { coverRange } from '../engine/cover'
import { highlandWeather } from './weather'
import { layeredWeather } from './layered'
import { windFrame } from '../engine/sand'
import { sandSurface, type SandInspection } from './sand-surface'
import { plumeMaterial } from './sand-plumes'
import { desert } from './desert'
import { tundra } from './tundra'
import { pebbleContacts } from './pebbles'
import { travellingContacts } from './occlusion'
import { stoneFinish } from './minerals'
import { scarpFinish, volcanicFinish } from './scarps'
import { hasScans, scanLayers } from './scan-pack'
import { daylight } from './daylight'
import { uplandSurface } from './uplands'
import { piedmont } from './piedmont'
import { pigmentNodes } from './pigments'
import * as T from 'three/webgpu'
import {
  attribute,
  Fn,
  If,
  cameraPosition,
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
  positionGeometry,
  uv,
  pow,
  reflector,
  screenUV,
  shadow,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { World } from '../engine/world'
import type { Frame } from '../engine/time'

type RGB = T.Node<'vec3'>
type Scalar = T.Node<'float'>

export function shading(
  world: World,
  noise: T.Texture,
  light: T.DirectionalLight,
  near?: T.DirectionalLight,
  blocks?: T.DirectionalLight,
  traced?: T.DataTexture,
  apronLight?: T.DirectionalLight,
) {
  const flowSetting = uniform(new T.Vector4()),
    shoreDepth = uniform(0),
    turbidity = uniform(0)
  const sun = uniform(new T.Vector3()),
    drift = uniform(0),
    time = uniform(0),
    windSpeed = uniform(0),
    sandLift = uniform(0),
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
  const p = positionWorld.add(origin)
  const absoluteEye = cameraPosition.add(origin)
  const delta = positionWorld.sub(cameraPosition),
    distance = delta.length(),
    ray = normalize(delta)
  const mu = dot(ray, sun).saturate()
  const glow = solar.mul(pow(mu, 9).mul(0.35).add(pow(mu, 70).mul(0.95)))
  const scatter = horizon.mul(0.76).add(glow.mul(0.9))
  const dunes = world.terrain.elevation?.dunes
  const transport = dunes?.transport
    ? sandSurface(world, noise, p, ray, sun, drift, sandLift)
    : undefined
  const bearing = windFrame(dunes?.heading ?? 0)
  const axis = vec2(bearing.x, bearing.z)
  const wind = transport ? axis.mul(drift.negate()) : vec2(drift, drift.mul(0.3))
  const passes = world.render.passes
  const shade = passes?.shadows === false ? undefined : shadow(light)
  // The shadow output is scalar for opaque casters (Three r187).
  const fine = near ? shadow(near) : undefined
  const intermediate = blocks ? shadow(blocks) : undefined
  const apron = apronLight ? shadow(apronLight) : undefined
  const coarse = shade ? (shade as unknown as Scalar) : float(1)
  // Each directional map costs five PCF calls. Outside its fade window
  // skip the filter entirely, including the 18 m pebble pass in a vista.
  const visibility = !fine
    ? coarse
    : Fn(() => {
        const value = coarse.toVar()
        const nearOnly = !!(world.terrain.elevation?.piedmont || apron)
        const a = nearOnly ? 6.5 : 87,
          b = nearOnly ? 7.8 : 151
        if (intermediate)
          If(distance.lessThan(159), () => {
            const mask = intermediate as unknown as Scalar
            value.assign(value.min(mix(mask, float(1), smoothstep(115, 159, distance))))
          })
        // A coarser minimum at the centre of a small clast grows a dark
        // collar beyond its contact. Crossfade adjacent contact passes.
        const contact = float(1).toVar()
        if (apron)
          If(distance.greaterThan(a).and(distance.lessThan(55)), () => {
            contact.assign(mix(apron as unknown as Scalar, float(1), smoothstep(41, 55, distance)))
          })
        If(distance.lessThan(b), () => {
          contact.assign(mix(fine as unknown as Scalar, contact, smoothstep(a, b, distance)))
        })
        return value.min(contact)
      })()
  const field = (uv: T.Node<'vec2'>) => texture(noise, uv)
  const weather = !world.terrain.elevation
    ? undefined
    : passes?.volume === false
      ? layeredWeather(world, noise, absoluteEye, p, ray, distance, sun, mu, wind, clouds, haze)
      : highlandWeather(world, noise, absoluteEye, p, ray, distance, sun, mu, wind, clouds, haze, origin)
  const transfer = traced ? texture(traced, screenUV).level(float(0)) : undefined
  const reach = transfer ? transfer.a.lessThan(0).select(visibility, transfer.a) : visibility
  const sunlight = weather?.sunlight(p)
  const illumination = sunlight ? reach.mul(sunlight) : reach
  const scanned = hasScans(world)
  const outdoor =
    transport || scanned || env.lighting || transfer
      ? daylight(world, sun, ray, weather?.lighting, transfer)
      : undefined
  // Grass and airborne dust are drawn in front of the traced opaque
  // surface. Sample the sun at their own position, not at a ray hit behind.
  const auxiliary = (sunlight ? visibility.mul(sunlight) : visibility).mul(outdoor?.direct ?? 1)
  const stones = !!(world.rocks?.length || world.terrain.elevation?.piedmont || world.terrain.ledges)
  const layers = scanned ? scanLayers(world, stones) : undefined
  const finish =
    layers && stones
      ? stoneFinish(
          layers,
          outdoor!,
          palette,
          noise,
          p,
          sun,
          illumination,
          origin,
          !!world.terrain.strata,
        )
      : undefined
  const cliffs =
    layers && world.terrain.ledges && world.terrain.ledges.face !== 'sandstone'
      ? volcanicFinish(
          world.terrain.ledges.face,
          layers,
          outdoor!,
          palette,
          noise,
          p,
          sun,
          illumination,
          distance,
          finish!.climate,
          !!world.terrain.strata,
        )
      : layers &&
          (world.terrain.elevation?.piedmont?.scarps?.length ||
            world.terrain.ledges?.face === 'sandstone')
        ? scarpFinish(layers, outdoor!, palette, noise, p, sun, illumination, distance)
        : undefined
  const mountain = world.terrain.elevation?.piedmont
    ? piedmont(world, noise, p, ray, sun, illumination, palette, transport!, outdoor!, layers, !!traced)
    : undefined
  const contacts =
    scanned && world.terrain.ledges && !transfer ? travellingContacts(p, distance) : undefined
  const terrainLayer =
    mountain ??
    (world.terrain.profile === 'desert'
      ? desert(world, noise, p, ray, sun, illumination, palette, transport, outdoor, layers)
      : world.terrain.profile === 'tundra'
        ? tundra(
            world,
            noise,
            p,
            ray,
            sun,
            illumination,
            palette,
            transport,
            outdoor,
            layers,
            contacts?.ao,
          )
        : undefined)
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
  function material(node: RGB, opacity: Scalar = float(1)) {
    const mat = new T.MeshBasicNodeMaterial()
    // Shadow casters are opaque. Keeping this graph out of colorNode prevents
    // the depth-only pass from sampling its own depth texture for alpha.
    const edge = screenUV.sub(0.5).length()
    const falloff = float(1).sub(smoothstep(0.26, 0.82, edge).mul(0.31))
    mat.fragmentNode = vec4(node.mul(falloff), opacity)
    return mat
  }
  function dome() {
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
    const m = material(weather ? weather.dome() : mix(gradient.add(glow).add(disc), cloudLight, cover))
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
  // The still renderer already traces the individual pebble triangles.
  // Doubling their footprint here would darken contacts a second time
  // and consume a 17th binding on WebGPU's 16-texture baseline.
  const imprint = contacts ? pebbleContacts() : undefined
  function litGround(radiance: RGB) {
    if (!imprint) return atmospheric(radiance)
    const q = p.xz.sub(uniform(imprint.center)).div(imprint.span).add(0.5)
    const fade = smoothstep(4.8, 7.4, distance).oneMinus()
    const occluded = texture(imprint.map, q).r.mul(fade).mul(0.79)
    return atmospheric(radiance.mul(occluded.oneMinus()))
  }
  function land() {
    if (terrainLayer) {
      const lit = litGround(terrainLayer.ground(false))
      return material(transport?.display(lit) ?? lit)
    }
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
    if (outdoor) {
      const mesa = t.profile === 'mesa'
      const level = p.y.sub(world.water?.level ?? -999)
      const coast = smoothstep(0.2, 5.6, level).oneMinus()
      const debris = smoothstep(0.56, 0.92, normalWorld.y.add(detail.r.sub(0.5).mul(0.27)))
      const bank = smoothstep(0.06, 0.82, level)
      const mottled = grain.b.mul(0.46).add(detail.g.mul(0.54))
      const growth = mesa
        ? smoothstep(0.42, 0.72, mottled).mul(debris)
        : smoothstep(0.31, 0.68, mottled).mul(bank).mul(debris).mul(snow.oneMinus())
      // The warm plateau has no snow. Hard dry crust and loose orange
      // gravel share its palette, while the alpine bank retains wet sand.
      const cap = mesa ? factor.mul(debris).mul(0.43) : snow
      const weathered = mesa
        ? mix(albedo, palette.high.mul(0.34), 0.41).mul(vec3(0.94, 1.11, 1.24))
        : mix(albedo, color('#6f714d').mul(tint), growth.mul(0.47)).mul(coast.mul(-0.27).add(1))
      return material(
        litGround(
          uplandSurface({
            layers,
            daylight: outdoor,
            p,
            noise,
            sun,
            light: illumination,
            pigment: contacts ? weathered.mul(contacts.ao.mul(-0.67).add(1)) : weathered,
            slope: n.sub(normalWorld).mul(0.65),
            fill: palette.rock.rgb,
            snow: cap,
            growth,
            deposit: debris,
            wet: mesa ? float(0) : coast,
            contact: contacts ? contacts.ao.mul(-0.67).add(1) : float(1),
          }),
        ),
      )
    }
    if (world.rocks?.length) {
      const gravel = field(projected.mul(0.153))
      const grit = field(projected.mul(0.657))
      const near = smoothstep(20, 140, distance).oneMinus()
      const tone = gravel.g.mul(0.43).add(grit.r.mul(0.88)).add(grit.b.mul(0.36)).add(0.17)
      const micro = vec3(gravel.b.sub(0.5), grit.r.sub(0.5), grit.g.sub(0.5)).mul(0.4).mul(near)
      return material(lighting(albedo.mul(mix(float(1), tone, near)), normalize(n.add(micro)), 0.033))
    }
    return material(lighting(albedo, n, 0.042))
  }
  function stone() {
    if (finish) return material(atmospheric(finish.reflect()))
    if (terrainLayer) return material(atmospheric(terrainLayer.ground(true)))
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
    return material(lighting(rock.mul(tint), surface, 0.045))
  }
  function leaves(moving = false) {
    const root = attribute('plantRoot', 'vec4')
    const shape = attribute('plantShape', 'vec4')
    const blade = uv()
    const top = blade.y
    const pale = smoothstep(1.2, 1.6, blade.x)
    const patch = field(p.xz.mul(0.022))
    const coastal = world.terrain.elevation?.dunes
    const green = mix(
      color(coastal ? '#514d3b' : '#38491a'),
      color(coastal ? '#afa178' : '#97823f'),
      smoothstep(0.18, 0.77, blade.x.mul(0.42).add(patch.r.mul(0.58))),
    )
    const albedo = mix(green.mul(top.mul(0.82).add(0.06)), color('#bcbca0'), pale)
    const backlight = pow(mu, 6).mul(0.35)
    const transmission = normalWorld.dot(sun).abs().mul(0.39).add(0.43).add(backlight)
    const ambient = horizon
      .mul(0.56)
      .add(sky.mul(0.57))
      .mul(outdoor?.sky ?? 1)
    let lit = albedo.mul(
      ambient.add(
        solar
          .mul(auxiliary)
          .mul(transmission)
          .mul(coastal ? 1.65 : 2.18),
      ),
    )
    const biome = world.terrain.elevation?.biome
    if (biome) {
      const desert = biome !== 'grassland'
      const amber = color(desert ? '#ac8452' : '#b4a96d')
      const variation = moving
        ? blade.x.mul(0.29).add(shape.z.oneMinus().mul(0.52)).add(shape.w.mul(0.19))
        : blade.x.mul(0.43).add(patch.r.mul(0.57))
      const pigment = mix(
        palette.high,
        amber,
        smoothstep(0.21, 0.81, variation).mul(desert ? 0.91 : 0.58),
      )
      const bladeTone = moving
        ? mix(
            mix(color(desert ? '#695338' : '#435322'), palette.high, shape.z.mul(0.52).add(0.28)),
            amber,
            smoothstep(0.17, 0.95, variation.add(blade.x.sub(0.53).mul(0.19))).mul(desert ? 0.94 : 0.85),
          )
        : pigment
      const body = moving
        ? bladeTone
            .mul(top.mul(0.92).add(0.22))
            .mul(shape.w.mul(0.34).add(0.88))
            .mul(blade.x.mul(0.43).add(0.79))
        : mix(pigment.mul(top.mul(0.94).add(0.17)), color('#dbd9bc'), pale)
      const forward = pow(mu, 4).mul(top).mul(0.42)
      const incidence = moving ? shape.w.mul(0.55).add(0.22) : normalWorld.dot(sun).abs()
      const wrap = incidence.mul(0.28).add(sun.y.mul(0.58)).add(0.21)
      const ambient = sky
        .mul(1.32)
        .add(horizon.mul(0.22))
        .mul(outdoor?.sky ?? 1)
      const directed = solar.mul(wrap.add(forward)).mul(auxiliary).mul(2.15)
      lit = body.mul(ambient.add(moving ? directed.mul(desert ? 0.62 : 1.08) : directed))
    }
    const tint =
      passes?.atmosphere === false ? lit : mix(scatter, lit, exp(distance.mul(haze).mul(-0.00019)))
    const m = material(tint)
    m.side = T.DoubleSide
    const local = moving ? root.xyz : positionLocal.add(origin)
    const gust = texture(noise, local.xz.add(wind.mul(0.47)).mul(0.021))
      .level(float(0))
      .r.sub(0.5)
    const flicker = local.x.mul(2.8).add(local.z.mul(1.75)).add(drift.mul(0.84)).sin()
    const amplitude = gust
      .mul(0.9)
      .add(flicker.mul(0.16))
      .add(0.25)
      .mul(windSpeed.mul(0.071).clamp(-1, 1))
    const bend = (transport ? vec3(axis.x, 0, axis.y) : vec3(1, 0, 0.36))
      .mul(amplitude)
      .mul(top.mul(top))
    if (moving) {
      const delta = vec3(
        positionGeometry.x.mul(shape.x).sub(positionGeometry.z.mul(shape.y)),
        positionGeometry.y.mul(root.w),
        positionGeometry.z.mul(shape.x).add(positionGeometry.x.mul(shape.y)),
      )
      const foot = root.xyz.sub(origin)
      // Collapse the whole blade (including wind) to its fixed root
      // before its cell can be recycled. No alpha sorting or history.
      const fade = smoothstep(
        shape.w.mul(2).add(6),
        coverRange,
        foot.sub(cameraPosition).length(),
      ).oneMinus()
      const lean = vec3(1, 0, 0.36).mul(shape.w.sub(0.5)).mul(top.mul(top)).mul(0.16)
      m.positionNode = foot.add(
        delta
          .add(bend.mul(root.w.mul(0.65)))
          .add(lean.mul(root.w))
          .mul(fade),
      )
    } else m.positionNode = positionLocal.add(bend.mul(0.24))
    return m
  }
  function metal(hex: string) {
    const plate = projected.mul(vec2(0.12, 0.035)).fract()
    const seam = plate.x.min(plate.y).smoothstep(0, 0.065)
    const panel = detail.g.mul(0.2).add(breakup).add(0.25).mul(seam.mul(0.38).add(0.62))
    const base = color(hex).mul(panel).mul(1.6)
    return material(lighting(base, normalWorld, 0.36))
  }
  const mirror =
    world.water && passes?.reflections !== false
      ? reflector({ resolutionScale: 0.5, bounces: false })
      : undefined
  function water() {
    if (!world.water) return
    if (mirror) mirror.reflector.updateBeforeType = 'render'
    if (terrainLayer) {
      const bed = attribute('bedHeight', 'float')
      const depth = float(world.water.level).sub(bed).max(0)
      const shallow = smoothstep(0.02, 1.8, depth).oneMinus()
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
      const wave = swirl.gb
        .sub(0.5)
        .mul(0.69)
        .add(rapids.gb.sub(0.5))
        .add(small.gb.sub(0.5).mul(0.47))
        .mul(chop)
      const ripple = along.mul(wave.x.mul(0.153)).add(across.mul(wave.y.mul(0.096)))
      const normal = normalize(vec3(ripple.x, 1, ripple.y))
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
      const distortion = wave.mul(vec2(0.023, 0.079)).add(drift.mul(chop.mul(0.017)))
      if (mirror) mirror.uvNode = screenUV.flipX().add(distortion.mul(smoothstep(0, 0.31, depth)))
      const reflected = mirror ? mirror.rgb : horizon
      const reflection = mix(reflected, horizon.mul(0.79), float(0.29).add(swirl.r.mul(0.11)).mul(chop))
      const fresnel = pow(facing.oneMinus(), 3)
        .mul(chop.mul(-0.34).add(0.88))
        .add(0.105)
        .mul(shallow.mul(chop.min(1).mul(-0.4)).add(1))
      const surface = mix(bedColor, reflection, fresnel)
      const light = solar.mul(illumination).mul(sparkle)
      const radiance = atmospheric(surface.add(light))
      if (world.water.shoreDepth === undefined) return material(radiance)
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
      const film = material(radiance, opacity)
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
      mix(atmospheric(base), mirror ? mirror.rgb : horizon, fresnel).add(
        solar.mul(glint).mul(visibility).mul(3),
      ),
    )
  }
  return {
    dome,
    plumes: world.terrain.elevation?.dunes?.transport
      ? plumeMaterial(world, noise, origin, sun, drift, windSpeed, sandLift, auxiliary)
      : undefined,
    land,
    metal,
    stone,
    cliff: cliffs ? () => material(atmospheric(cliffs.reflect())) : undefined,
    releaseCliffMaps: cliffs?.dispose,
    leaves,
    water,
    mirror,
    signal: () => material(atmospheric(color(world.architecture.signal).mul(3.2))),
    ready: Promise.all([
      weather && 'ready' in weather ? weather.ready : undefined,
      terrainLayer?.ready,
      layers?.ready,
      cliffs?.ready,
    ]).then(() => {}),
    chart: weather?.lighting,
    setContacts: terrainLayer?.setContacts,
    setGravel: mountain?.setGravel ?? imprint?.set,
    trackContacts: contacts?.track,
    relight: mountain?.relight,
    update(frame: Frame, offset: T.Vector3, diagnostic: SandInspection = false) {
      transport?.update(frame, diagnostic)
      palette.update(frame.pigments)
      if (finish) {
        finish.varnish.value = frame.piedmont?.varnish ?? 0.41
        finish.climate.value.set(
          frame.snowLine,
          world.terrain.profile === 'alpine' ? 0.39 : frame.cover,
          frame.wetness,
        )
      }
      terrainLayer?.update(frame)
      outdoor?.update(frame)
      origin.value.copy(offset)
      sun.value.set(...frame.sun)
      windSpeed.value = frame.environment.wind
      sandLift.value =
        (frame.transport?.saltation ?? 0) *
        Math.min(1, Math.max(0, (Math.abs(frame.environment.wind) - 3) / 6))
      time.value = frame.t
      drift.value = frame.drift
      haze.value = frame.environment.haze
      clouds.value = frame.environment.clouds
      weather?.update(frame.mist, frame.cloudBase)
      const heading = (frame.current.heading * Math.PI) / 180
      flowSetting.value.set(-Math.sin(heading), Math.cos(heading), frame.current.speed, frame.ripples)
      turbidity.value = frame.sediment
      shoreDepth.value = frame.shoreDepth
    },
    dispose() {
      weather?.dispose()
      terrainLayer?.dispose()
      cliffs?.dispose()
      layers?.dispose()
      imprint?.map.dispose()
      contacts?.dispose()
      mirror?.dispose()
      shade?.dispose()
      fine?.dispose()
      intermediate?.dispose()
      apron?.dispose()
    },
  }
}
