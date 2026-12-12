import * as T from 'three/webgpu'
import {
  color,
  dot,
  float,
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
import shingle from '../../assets/tundra/shingle.jpg?url'

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

function surfaces() {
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
  const tiles = { stone: load(stone), lichen: load(lichen), lava: load(lava), shingle: load(shingle) }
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

export function tundra(
  world: World,
  noise: T.Texture,
  p: V3,
  ray: V3,
  sun: V3,
  visibility: Scalar,
  wind: T.Node<'vec2'>,
  clouds: Scalar,
) {
  const t = world.terrain
  const maps = surfaces()
  const cover = uniform(0.7),
    wetness = uniform(0.5)
  const height = p.y.sub(world.water?.level ?? 0)
  const field = (uv: T.Node<'vec2'>) => texture(noise, uv)
  const panorama = color(world.environment.horizon)
  const sky = color(world.environment.zenith)
  const solar = color(world.environment.sun)
  const projected = p.xz.add(vec2(p.y.mul(0.41), p.y.mul(0.83)))
  const cloudPoint = p.xz.add(sun.xz.mul(float(1700).sub(p.y).div(sun.y.max(0.1)))).add(wind)
  const cloudUV = cloudPoint.mul(0.000093)
  const density = field(cloudUV)
    .r.mul(0.76)
    .add(field(cloudUV.mul(3.43)).r.mul(0.24))
  const edge = float(0.75).sub(clouds.mul(0.416))
  const light = smoothstep(edge.sub(0.045), edge.add(0.098), density).oneMinus()
  const irradiance = visibility.mul(light.mul(0.86).add(0.14))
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
    const gravel = plane(maps.shingle, p.mul(0.47))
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
    const moss = smoothstep(1.25, 1.54, growth)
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
    const contact = boulder ? smoothstep(-0.07, 0.28, positionGeometry.y).mul(0.56).add(0.44) : float(1)
    const tint = base.mul(tone.mul(tone)).mul(contact)
    const local = mix(mix(gravel.gradient, cracks.gradient, stoneZone), lichen.gradient, moss)
    const grad = sheets.gradient.mul(0.63).add(mid.gradient.mul(1.38)).add(local.mul(1.98))
    const normal = normalize(n.add(grad.sub(n.mul(dot(grad, n)))))
    const bounce = sky.mul(0.45).add(panorama.mul(n.y.mul(0.34).add(0.5)))
    const sunlit = solar.mul(irradiance).mul(3.5)
    const diffuse = dot(normal, sun).saturate()
    const facing = dot(normal, ray.negate()).saturate()
    const fresnel = pow(facing.oneMinus(), 4).mul(0.16).add(0.027)
    const sheen = wet.mul(moss.mul(0.68).oneMinus()).mul(snow.oneMinus())
    const highlight = pow(dot(normal, normalize(sun.sub(ray))).saturate(), 42)
    const glossy = sunlit.mul(highlight.mul(2.7)).add(panorama.mul(0.32))
    return tint.mul(bounce.add(sunlit.mul(diffuse))).add(glossy.mul(sheen.mul(fresnel)))
  }
  return {
    ground,
    irradiance,
    ready: maps.ready,
    dispose: maps.dispose,
    update(frame: Frame) {
      cover.value = frame.cover
      wetness.value = frame.wetness
    },
  }
}
