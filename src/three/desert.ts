import type * as T from 'three/webgpu'
import {
  attribute,
  color,
  dot,
  float,
  fwidth,
  mix,
  normalWorld,
  normalize,
  positionGeometry,
  pow,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl'
import { rad, type Frame } from '../engine/time'
import type { World } from '../engine/world'
import type { PigmentNodes } from './pigments'
import { sandDiffuse, type SandSurface } from './sand-surface'
import { localOcclusion } from './occlusion'
import { surfaceMaps } from './terrain-maps'
import { scanPlane } from './minerals'
import type { ScanLayers } from './scan-pack'
import sand from '../../assets/desert/sand.jpg?url'
import clay from '../../assets/desert/clay.jpg?url'
import stone from '../../assets/tundra/stone.jpg?url'

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

// Sand-sheet shading in world metres. A projected ripple's normal fades
// before its wavelength falls below the footprint of a screen pixel.
export function desert(
  world: World,
  noise: T.Texture,
  p: V3,
  ray: V3,
  sun: V3,
  irradiance: Scalar,
  palette: PigmentNodes,
  transport?: SandSurface,
  outdoor?: import('./daylight').Daylight,
  scans?: ScanLayers,
) {
  const site = world.terrain.elevation!
  const a = rad(site.dunes!.heading)
  const direction = vec2(Math.sin(a), -Math.cos(a))
  const cross = vec2(Math.cos(a), Math.sin(a))
  const level = site.dunes!.playaLevel
  const maps = surfaceMaps({ sand, stone, clay: level === undefined ? undefined : clay })
  const patch = world.meadows?.[0]?.center
  const contacts =
    world.rocks?.length || patch
      ? localOcclusion(
          patch ?? site.focus ?? [0, 0],
          p,
          undefined,
          transport ? site.dunes!.heading : undefined,
        )
      : undefined
  const amount = uniform(world.terrain.weathering ?? 0)
  const driftTime = uniform(0)
  const windStrength = uniform(0)
  const sky = color(world.environment.zenith)
  const solar = color(world.environment.sun)
  const horizon = color(world.environment.horizon)
  const n = normalWorld
  const along = dot(direction, p.xz)
  const across = dot(cross, p.xz)
  const drift = texture(noise, vec2(along.mul(0.0006), across.mul(0.00033)))
  const rippleField = texture(noise, vec2(along.mul(0.012), across.mul(0.0048)))
  const grainsAt = transport?.grainsAt ?? ((uv: T.Node<'vec2'>) => texture(noise, uv))
  const grains = grainsAt(p.xz.mul(0.28))
  // Fine grains are aperiodic relative to the 2 m scan. Mip filtering
  // removes the glint as soon as the camera cannot resolve a grain.
  const grit = grainsAt(vec2(p.x.mul(3.87).add(p.z.mul(1.27)), p.z.mul(3.87).sub(p.x.mul(1.27))))
  const textureUV = vec2(p.x, p.z.negate())
  const particles = texture(maps.maps.sand, textureUV.mul(0.5))
  const abrasion = texture(maps.maps.stone, textureUV.mul(0.24))
  const bounce = sky.mul(0.72).add(vec3(0.128, 0.171, 0.248))
  const direct = solar.mul(irradiance).mul(3.47)
  function ground(boulder: boolean) {
    if (boulder) {
      const sides = texture(maps.maps.stone, p.xy.add(p.z.mul(0.39)).mul(0.43))
      const base = mix(palette.rock, palette.sand, smoothstep(0.34, 0.86, n.y).mul(0.45))
      const tint = base
        .mul(sides.b.mul(1.22).add(abrasion.b.mul(0.85)))
        .mul(smoothstep(-0.06, 0.4, positionGeometry.y).mul(0.56).add(0.44))
      if (outdoor)
        return outdoor.illuminate({
          albedo: tint,
          normal: n,
          geometric: n,
          roughness: float(0.74),
          diffuse: dot(sun, n).saturate(),
          light: irradiance,
          skyView: float(1),
          ground: palette.sand.rgb,
          ao: float(1),
        })
      return tint.mul(bounce.add(direct.mul(dot(sun, n).saturate())))
    }
    const data = world.terrain.weathering !== undefined
    const hollow = data ? attribute('shelter', 'float').mul(amount) : float(0)
    const channel = data ? attribute('runoff', 'float').mul(amount) : float(0)
    const windward = dot(n.xz, direction).negate()
    const lee = data ? attribute('windShadow', 'float').mul(amount) : float(0)
    const exposed = lee.mul(-0.8).add(1)
    const scoured = smoothstep(-0.14, 0.35, windward).mul(amount).mul(exposed)
    const deposit = smoothstep(-0.16, 0.67, hollow)
      .mul(0.45)
      .add(channel.mul(0.42))
      .add(lee.mul(0.17))
      .add(smoothstep(0.04, 0.39, windward.negate()).mul(amount).mul(0.1))
    // Coarser wind streaks expose bands of iron-rich grains between the
    // fine wave trains. Cross-wind variation slowly breaks their length.
    const traces = texture(
      noise,
      vec2(along.mul(0.00165), across.mul(0.038).add(drift.r.mul(0.55)).add(rippleField.r.mul(0.043))),
    )
    const lag = smoothstep(0.51, 0.75, traces.r.add(rippleField.r.sub(0.5).mul(0.44))).mul(amount)
    const strength = smoothstep(0.15, 0.61, rippleField.r.add(drift.g.mul(0.16)))
      .mul(scoured.mul(0.46).add(0.54))
      .mul(lag.mul(-0.46).add(1))
    // Use two separate phase gradients so a fork does not turn the entire
    // surface into a coherent zebra pattern. The waves follow the dune axis.
    const wobble = texture(noise, vec2(along.mul(0.043), across.mul(0.105)))
    const phase = along
      .mul(32)
      .add(across.mul(2.12))
      .add(rippleField.r.mul(55))
      .add(wobble.r.mul(14))
      .add(grains.r.mul(2.65))
    const phase2 = along.mul(43.4).sub(across.mul(3.65)).add(wobble.r.mul(23)).add(rippleField.r.mul(35))
    const wave = (v: Scalar) =>
      v
        .sin()
        .add(
          v
            .mul(2)
            .sin()
            .mul(0.26)
            .mul(smoothstep(0.4, 1.33, fwidth(v)).oneMinus()),
        )
        .mul(smoothstep(0.63, 3.1, fwidth(v)).oneMinus())
    const ripples = mix(wave(phase), wave(phase2), smoothstep(0.39, 0.67, wobble.r)).mul(strength)
    // Fluvial clay is restricted to low, nearly level ground. The same
    // elevation in the worker damps secondary dunes, leaving the large
    // slip faces intact. Vary the contact line on three separate scales.
    const crust =
      level === undefined
        ? float(0)
        : smoothstep(
            level - 4,
            level + 17,
            p.y.add(drift.r.sub(0.5).mul(24)).add(rippleField.r.sub(0.5).mul(3)),
          )
            .oneMinus()
            .mul(smoothstep(0.045, 0.207, n.xz.length().add(traces.r.sub(0.5).mul(0.044))).oneMinus())
    // Two non-aligned projections of a two-metre scan. Rotate slopes back
    // into world space before blending. Slight advection of the UV by a
    // static field breaks the rows without moving cracks over time.
    const mudMap = maps.maps.clay
    let mudGradient: T.Node<'vec2'> = vec2(0),
      mudValue: Scalar = float(0.467)
    if (mudMap) {
      const uv = textureUV.mul(0.5).add(vec2(rippleField.r, wobble.r).mul(0.24))
      const a = texture(mudMap, uv)
      const b = texture(
        mudMap,
        vec2(uv.x.mul(0.8).add(uv.y.mul(0.6)), uv.y.mul(0.8).sub(uv.x.mul(0.6))).mul(1.17),
      )
      const blend = smoothstep(0.405, 0.585, rippleField.r.mul(0.57).add(wobble.r.mul(0.43)))
      const bx = b.r.sub(0.5),
        by = b.g.sub(0.5)
      const slopes = vec2(bx.mul(0.8).sub(by.mul(0.6)), bx.mul(0.6).add(by.mul(0.8)))
      mudGradient = mix(a.rg.sub(0.5), slopes, blend).mul(vec2(0.98, -0.98))
      mudValue = mix(a.b, b.b, blend)
    }
    const windSand = transport?.ground(crust.oneMinus(), float(0), contacts?.wake)
    const sandSlope = (windSand ? windSand.gradient.xz : direction.mul(ripples.mul(0.09)))
      .add(vec2(particles.r.sub(0.5), particles.g.oneMinus().sub(0.5)).mul(0.31))
      .add(grains.gb.sub(0.5).mul(0.06))
      .add(grit.gb.sub(0.5).mul(0.142))
    const dust = scans ? scanPlane(scans, 'sand', textureUV.mul(0.5).add(drift.rg.mul(0.19))) : undefined
    const clay = scans
      ? scanPlane(scans, 'clay', textureUV.mul(0.5).add(rippleField.rg.mul(0.31)))
      : undefined
    let surface = mix(sandSlope, mudGradient, crust)
    if (dust && clay)
      surface = surface.add(mix(dust.gradient.xz.mul(0.41), clay.gradient.xz.mul(0.26), crust))
    const g = vec3(surface.x, 0, surface.y)
    const normal = normalize(n.add(g.sub(n.mul(dot(n, g)))))
    const face = dot(normal, sun).saturate()
    const facing = dot(normal, ray.negate()).saturate()
    const zenith = n.y.saturate()
    const mineral = drift.r
      .sub(0.45)
      .mul(0.37)
      .add(rippleField.r.sub(0.47).mul(0.17))
      .add(traces.r.sub(0.48).mul(0.18))
    const pale = deposit.mul(0.28).add(scoured.mul(0.12)).add(mineral).saturate()
    const sandBase = mix(
      mix(palette.sand, palette.high, windSand ? pale.add(windSand.pale).saturate() : pale),
      palette.rock,
      lag.mul(0.21),
    )
    const sediment = smoothstep(0.38, 0.79, deposit.add(drift.r.mul(0.14)))
    const pavement = mix(palette.rock, palette.high, abrasion.b.mul(0.79))
    const tone = particles.b
      .sub(0.47)
      .mul(0.81)
      .add(grains.g.sub(0.5).mul(0.13))
      .add(grit.g.sub(0.5).mul(0.195))
      .add(windSand ? windSand.gain.sub(1) : ripples.mul(0.066))
      .add(mineral.mul(0.47))
      .add(1)
    const evaporite = smoothstep(
      0.39,
      0.68,
      drift.r.mul(0.8).add(rippleField.r.mul(0.25)).add(channel.mul(0.7)),
    )
    const pan = mix(color('#94694b'), color('#eee0c6'), evaporite).mul(
      mudValue.sub(0.467).mul(1.81).add(traces.r.sub(0.5).mul(0.21)).add(1).max(0.12),
    )
    let tint = mix(mix(sandBase, pavement, sediment.mul(0.64)).mul(tone), pan, crust)
    let occlusion = contacts ? contacts.ao.mul(-0.78).add(1) : float(1)
    let roughness: T.Node<'float'> = float(0.86)
    if (dust && clay) {
      // Preserve salt and iron colours from the deposition model. Modulate
      // in linear space with the sRGB-decoded sand and clay reflectance.
      const sandTint = dust.color.mul(vec3(3.77, 8.1, 14.9))
      const clayTint = clay.color.mul(vec3(4.5, 8.4, 15.2))
      tint = tint.mul(mix(sandTint, clayTint, crust).mul(0.45).add(0.55))
      occlusion = occlusion.mul(mix(dust.ao, clay.ao, crust).mul(0.62).add(0.38))
      roughness = mix(dust.roughness, clay.roughness, crust).mul(0.8).add(0.18)
    }
    const shade = contacts && patch ? contacts.trail(sun).mul(crust).mul(-0.94).add(1) : float(1)
    const skyLight = bounce.mul(zenith.mul(0.74).add(0.26)).mul(hollow.mul(-0.32).add(0.95))
    const sandLight = vec3(0.23, 0.119, 0.053).mul(dot(n, sun).negate().saturate()).mul(deposit.add(0.2))
    const light = skyLight.add(sandLight)
    const clayShape = face.mul(0.88).add(face.sqrt().mul(0.12))
    const shape = windSand ? mix(sandDiffuse(normal, ray, sun).mul(1.105), clayShape, crust) : clayShape
    const sheen = pow(facing.oneMinus(), 4).mul(0.049).mul(zenith)
    const glints = smoothstep(0.807, 0.991, grit.b)
      .mul(grit.g)
      .mul(face)
      .mul(0.275)
      .mul(crust.oneMinus())
    // Transported grains skim the *exposed* surface. Underlying ripples,
    // bedrock and clay stay locked to the reference frame.
    const gustUV = vec2(
      along.sub(driftTime.mul(0.62)).mul(0.0038),
      across.mul(0.052).add(wobble.r.mul(0.13)).add(rippleField.r.mul(0.48)),
    )
    const sheet = texture(noise, gustUV).r
    const lifted = smoothstep(0.581, 0.795, sheet)
      .mul(windStrength)
      .mul(exposed)
      .mul(hollow.negate().saturate().add(0.12))
      .mul(crust.oneMinus())
      .mul(facing.oneMinus())
      .mul(0.044)
    const response = windSand ? windSand.scattering : solar.mul(glints.add(lifted))
    if (outdoor)
      return outdoor.illuminate({
        albedo: tint,
        normal,
        geometric: n,
        roughness,
        diffuse: shape,
        light: irradiance.mul(windSand ? shade.mul(windSand.visibility) : shade),
        skyView: hollow.mul(-0.32).add(1),
        ground: palette.sand.rgb,
        ao: occlusion,
        glints: response.mul(irradiance),
      })
    return tint
      .mul(light.add(direct.mul(shape).mul(windSand ? shade.mul(windSand.visibility) : shade)))
      .mul(occlusion)
      .add(horizon.mul(sheen).mul(irradiance))
      .add(response.mul(irradiance))
  }
  return {
    ground,
    ready: maps.ready,
    setContacts: contacts?.set,
    update(frame: Frame) {
      amount.value = frame.weathering
      driftTime.value = frame.drift
      windStrength.value = Math.min(1, Math.max(0, (Math.abs(frame.environment.wind) - 3) / 9))
    },
    dispose() {
      maps.dispose()
      contacts?.dispose()
    },
  }
}
