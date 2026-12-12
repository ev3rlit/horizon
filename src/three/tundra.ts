import { localOcclusion } from './occlusion'
import * as T from 'three/webgpu'
import {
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
import type { Frame } from '../engine/time'
import type { World } from '../engine/world'
import lava from '../../assets/tundra/lava.jpg?url'
import stone from '../../assets/tundra/stone.jpg?url'
import lichen from '../../assets/tundra/lichen.jpg?url'
import sandMap from '../../assets/tundra/sand.jpg?url'
import shingle from '../../assets/tundra/shingle.jpg?url'

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

function surfaces(coastal: boolean) {
  const loader = new T.TextureLoader()
  const loads: Promise<void>[] = []
  function load(url: string) {
    let map!: T.Texture
    loads.push(
      new Promise<void>((resolve, reject) => {
        map = loader.load(
          url,
          () => resolve(),
          undefined,
          () => reject(new Error('표면 자료를 열 수 없습니다. ' + url)),
        )
        map.wrapS = map.wrapT = T.RepeatWrapping
        map.anisotropy = 4
        map.colorSpace = T.NoColorSpace
      }),
    )
    return map
  }
  const tiles = {
    stone: load(stone),
    lichen: load(lichen),
    lava: load(lava),
    sediment: load(coastal ? sandMap : shingle),
  }
  return {
    ...tiles,
    ready: Promise.all(loads).then(() => {}),
    dispose: () => Object.values(tiles).forEach((t) => t.dispose()),
  }
}

// Each packed sample has a linear tangent-plane slope in RG and the
// square root of relative luminance in B. Accumulate gradients, not normals.
function strata(map: T.Texture, p: V3, weights: V3) {
  const side = texture(map, p.zy)
  const cap = texture(map, vec2(p.x, p.z.negate()))
  const face = texture(map, p.xy)
  const gradient = vec3(0, side.g.sub(0.5), side.r.sub(0.5))
    .mul(weights.x)
    .add(vec3(cap.r.sub(0.5), 0, cap.g.oneMinus().sub(0.5)).mul(weights.y))
    .add(vec3(face.r.sub(0.5), face.g.sub(0.5), 0).mul(weights.z))
  const value = dot(vec3(side.b, cap.b, face.b), weights)
  return { gradient, value }
}
function plane(map: T.Texture, p: V3) {
  const tile = texture(map, vec2(p.x, p.z.negate()))
  return { gradient: vec3(tile.r.sub(0.5), 0, tile.g.oneMinus().sub(0.5)), value: tile.b }
}

export function tundra(world: World, noise: T.Texture, p: V3, ray: V3, sun: V3, irradiance: Scalar) {
  const t = world.terrain
  const maps = surfaces(!!t.elevation?.dunes)
  const contacts = localOcclusion(t.elevation?.focus ?? [0, 0], p)
  const cover = uniform(0.7),
    wetness = uniform(0.5)
  const height = p.y.sub(world.water?.level ?? 0)
  const field = (uv: T.Node<'vec2'>) => texture(noise, uv)
  const panorama = color(world.environment.horizon)
  const sky = color(world.environment.zenith)
  const solar = color(world.environment.sun)
  const projected = p.xz.add(vec2(p.y.mul(0.41), p.y.mul(0.83)))
  function ground(boulder: boolean) {
    const n = normalWorld
    const power = n.mul(n).mul(n).mul(n)
    const weights = power.div(dot(power, vec3(1)).max(0.0001))
    const macro = field(projected.mul(0.00042))
    const patch = field(projected.mul(0.0023))
    const fleck = field(projected.mul(0.027))
    const warp = vec3(patch.r, macro.r, fleck.r).sub(0.5)
    const sheets = strata(maps.lava, p.mul(vec3(0.0033, 0.0052, 0.0033)).add(warp.mul(0.044)), weights)
    const mid = strata(maps.stone, p.mul(vec3(0.024, 0.043, 0.024)).add(warp.mul(0.026)), weights)
    const cracks = strata(maps.stone, p.mul(0.32), weights)
    const lichen = boulder ? strata(maps.lichen, p.mul(0.42), weights) : plane(maps.lichen, p.mul(0.42))
    const gravel = plane(maps.sediment, p.mul(t.elevation?.dunes ? 0.535 : 0.47))
    const bank = height.add(fleck.r.sub(0.5).mul(0.57)).add(patch.r.sub(0.5).mul(1.72))
    const stoneZone = boulder ? float(1) : smoothstep(0.62, 2, bank)
    const variation = macro.r
      .mul(0.35)
      .add(patch.r.mul(0.33))
      .add(fleck.r.mul(0.17))
      .add(sheets.value.sub(0.47).mul(0.85))
      .add(mid.value.sub(0.47).mul(0.46))
      .add(lichen.value.mul(0.15))
    const growth = n.y
      .mul(0.59)
      .add(cover.mul(0.6))
      .add(variation)
      .sub(smoothstep(t.snowLine * 0.35, t.snowLine * 0.35 + 650, p.y).mul(0.52))
    const moss = smoothstep(1.235, 1.48, growth)
      .mul(stoneZone)
      .mul(smoothstep(0.01, 0.52, bank))
      .mul(cover.mul(3).saturate())
    const ice = p.y.sub(t.snowLine).mul(0.0015).add(n.y.mul(0.6)).add(variation)
    const snow = smoothstep(0.91, 1.1, ice)
    const wet = wetness
      .mul(0.7)
      .add(smoothstep(0.04, 1.02, bank).oneMinus().mul(0.65))
      .saturate()
    const herb = mix(
      color('#4e532a'),
      color(t.high),
      smoothstep(0.27, 0.7, patch.r.mul(0.55).add(macro.r.mul(0.45))),
    )
    const stratum = p.y.mul(0.081).add(macro.r.mul(9)).add(p.x.mul(0.004)).sin()
    const basalt = color(t.rock).mul(stratum.mul(0.093).add(1))
    const mineral = mix(basalt.mul(0.72), basalt, stoneZone).mul(wet.mul(-0.45).add(1))
    const rock = mix(mineral, herb, moss)
    const base = mix(rock, color('#d0e0ef'), snow)
    const small = mix(mix(gravel.value, cracks.value, stoneZone), lichen.value, moss)
    const tone = small
      .sub(0.465)
      .mul(1.9)
      .add(sheets.value.sub(0.465).mul(1.52))
      .add(mid.value.sub(0.465).mul(1.35))
      .add(fleck.r.sub(0.5).mul(0.56))
      .add(patch.r.sub(0.5).mul(0.75))
      .mul(snow.mul(-0.61).add(1))
      .add(0.98)
      .clamp(0.17, 2.6)
    const contact = boulder
      ? smoothstep(0.03, 0.38, positionGeometry.y).mul(0.68).add(0.32)
      : contacts.ao.mul(-0.79).add(1)
    let tint = base.mul(tone.mul(tone)).mul(contact)
    const local = mix(mix(gravel.gradient, cracks.gradient, stoneZone), lichen.gradient, moss)
    let grad = sheets.gradient.mul(0.63).add(mid.gradient.mul(1.38)).add(local.mul(1.98))
    let porous: Scalar = float(0)
    const dunes = t.elevation?.dunes
    if (!boulder && dunes) {
      // Ripple crests are perpendicular to the prevailing wind. Fade the
      // periodic part as soon as its footprint approaches a single cycle.
      const h = (dunes.heading * Math.PI) / 180
      const dir = vec2(Math.sin(h), -Math.cos(h))
      const grain = field(p.xz.mul(0.237).add(fleck.rg.mul(0.034)))
      const shoal = plane(maps.sediment, p.mul(0.083).add(warp.mul(0.15)))
      const line = dot(p.xz, dir)
        .mul(55)
        .add(fleck.r.mul(27))
        .add(grain.r.mul(14))
        .add(shoal.value.mul(20))
      const ripple = line
        .sin()
        .mul(smoothstep(0.45, 2.7, fwidth(line)).oneMinus())
        .mul(smoothstep(0.32, 0.75, fleck.r))
      const dry = smoothstep(0.04, 1.2, bank.add(shoal.value.sub(0.46).mul(1.4)))
      const powder = dry
        .mul(0.47)
        .add(0.53)
        .mul(grain.g.sub(0.5).mul(0.53).add(grain.b.sub(0.5).mul(0.35)).add(1))
        .mul(patch.r.mul(0.71).add(fleck.r.mul(0.62)).add(0.32))
        .mul(ripple.mul(0.059).add(1))
        .mul(gravel.value.sub(0.46).mul(1.78).add(shoal.value.sub(0.46).mul(1.42)).add(1).max(0.2))
        .mul(wet.mul(-0.3).add(1))
      const slope = grain.gb
        .sub(0.5)
        .mul(0.145)
        .add(dir.mul(ripple.mul(0.058)))
      const sand = smoothstep(3, 26, bank.add(macro.r.mul(4)))
        .oneMinus()
        .mul(smoothstep(0.47, 0.78, n.y))
      grad = mix(
        grad,
        vec3(slope.x, 0, slope.y).add(gravel.gradient.mul(1.23)).add(shoal.gradient.mul(0.86)),
        sand,
      )
      porous = sand.mul(dry)
      tint = mix(tint, color(dunes.sand).mul(powder).mul(contact), sand)
    }
    const normal = normalize(n.add(grad.sub(n.mul(dot(grad, n)))))
    const bounce = sky.mul(0.45).add(panorama.mul(n.y.mul(0.34).add(0.5)))
    const sunlit = solar.mul(irradiance).mul(3.5)
    const diffuse = dot(normal, sun).saturate()
    const facing = dot(normal, ray.negate()).saturate()
    const fresnel = pow(facing.oneMinus(), 4).mul(0.16).add(0.027)
    const sheen = wet.mul(porous.mul(-0.91).add(1)).mul(moss.mul(0.68).oneMinus()).mul(snow.oneMinus())
    const highlight = pow(dot(normal, normalize(sun.sub(ray))).saturate(), 42)
    const glossy = sunlit.mul(highlight.mul(2.7)).add(panorama.mul(0.32))
    return tint.mul(bounce.add(sunlit.mul(diffuse))).add(glossy.mul(sheen.mul(fresnel)))
  }
  return {
    ground,
    irradiance,
    ready: maps.ready,
    setContacts: contacts.set,
    dispose() {
      maps.dispose()
      contacts.dispose()
    },
    update(frame: Frame) {
      cover.value = frame.cover
      wetness.value = frame.wetness
    },
  }
}
