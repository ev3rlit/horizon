import {
  Fn,
  attribute,
  dot,
  float,
  mix,
  normalWorld,
  normalize,
  pow,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from 'three/tsl'
import { scanGradient } from '../alpine'
import type { Block, CoastAtlas, Maps } from './atlas'
import type { Daylight, Scalar, SeaInputs, V2, V3 } from './light'

function sample(m: Maps, coord: V2) {
  return {
    color: texture(m.albedo, coord).rgb,
    normal: texture(m.normal, coord).rg,
    arm: texture(m.arm, coord).rgb,
  }
}
export function minerals(input: SeaInputs, atlas: CoastAtlas, light: Daylight) {
  const { p, ray, distance, sun, palette, world, time } = input
  const { aerial, air, blue, field, direct } = light
  const y = p.y.sub(world.water!.level)
  const warp = p.xz.add(vec2(p.y.mul(0.32), p.y.mul(0.65)))
  const fine = field(warp.mul(0.083)).rgb
  const fleck = field(warp.mul(1.13))
  const mottling = field(warp.mul(0.0087)).r
  const wash = y
    .sub(fine.r.sub(0.5).mul(0.43))
    .sub(fine.g.sub(0.5).mul(0.092))
    .sub(mottling.mul(0.62))
    .sub(time.mul(1.31).add(p.x.mul(0.23)).sin().mul(0.065))
  const wet = smoothstep(0.055, 0.46, wash)
    .oneMinus()
    .mul(0.82)
    .add(smoothstep(0.2, 2.95, wash).oneMinus().mul(0.18))
  const N = normalize(normalWorld)
  const near = smoothstep(1, 32, distance).oneMinus()
  function shade(base: V3, normal: V3, occlusion: Scalar, roughness: Scalar) {
    const n = atlas.plain ? N : normalize(normal)
    const wetness = atlas.plain ? float(0) : wet
    const oc = atlas.plain ? float(1) : occlusion.clamp(0.13, 1)
    const rough = atlas.plain ? float(0.73) : roughness.mul(wetness.mul(-0.66).add(1)).clamp(0.135, 0.91)
    const albedo = atlas.plain ? vec3(0.36) : base.mul(wetness.mul(-0.54).add(1))
    const half = normalize(sun.sub(ray))
    const nv = dot(n, ray.negate()).saturate().max(0.034)
    const nl = dot(n, sun).saturate()
    const nh = dot(n, half).saturate()
    const vh = dot(half, sun).saturate()
    const a2 = rough.pow2().pow2()
    const d = a2.div(nh.pow2().mul(a2.sub(1)).add(1).pow2().mul(Math.PI).max(0.00001))
    const k = rough.add(1).pow2().mul(0.125)
    const smith = (value: Scalar) => value.mul(k.oneMinus()).add(k)
    const f0 = wetness.mul(-0.016).add(0.039)
    const f = f0.add(f0.oneMinus().mul(pow(vh.oneMinus(), 5)))
    const spec = d
      .mul(f)
      .div(smith(nl).mul(smith(nv)).mul(4))
      .min(5)
    const sunMask = smoothstep(-0.15, 0.08, dot(N, sun))
    const directLight = direct.mul(sunMask).mul(nl).mul(oc.mul(0.35).add(0.65))
    const zenith = n.y.mul(0.49).add(0.51)
    const ambient = mix(vec3(0.144, 0.132, 0.119), air.mul(vec3(0.59, 0.69, 0.84)), zenith)
      .add(blue.mul(0.21))
      .mul(oc.pow(1.28))
    const bounce = vec3(0.046, 0.105, 0.138)
      .mul(smoothstep(0.5, 11, y).oneMinus())
      .mul(n.y.negate().saturate())
    const grazing = pow(nv.oneMinus(), 4).mul(0.7).add(0.027)
    const film = air.mul(wetness).mul(grazing).mul(oc).mul(zenith).mul(0.51)
    const diffuse = albedo.mul(ambient.add(bounce).add(directLight))
    return aerial(diffuse.add(spec.mul(directLight)).add(film))
  }
  // Lava beds break into opposing joint sets. Project each axis in its
  // own metric frame; never stretch a horizontal sand scan up the wall.
  function cliff() {
    const lava = atlas.layers.get('lava')
    const rough = p.mul(0.073)
    const joint = field(p.xz.mul(0.0021).add(p.y.mul(0.00011))).a
    const beds = field(vec2(p.x.add(p.z).mul(0.00089), p.y.mul(0.0044).sub(warp.x.mul(0.00047)))).r
    const oxide = smoothstep(0.37, 0.67, beds.add(mottling.sub(0.5).mul(0.4)))
    const stone = mix(palette.rock.rgb, palette.high.rgb, oxide.mul(0.72))
      .mul(joint.mul(0.46).add(0.74))
      .mul(mottling.mul(0.83).add(0.61))
    if (!lava) return { base: stone, normal: N, occlusion: float(0.92), roughness: float(0.83) }
    const w = N.abs().pow(4)
    const blend = w.div(w.x.add(w.y).add(w.z).max(0.0001))
    const q = rough.add(vec3(beds, 0.7, oxide).mul(0.035))
    const a = sample(lava, q.zy),
      b = sample(lava, q.xz),
      c = sample(lava, q.xy)
    const pigment = a.color.mul(blend.x).add(b.color.mul(blend.y)).add(c.color.mul(blend.z))
    const ao = a.arm.r.mul(blend.x).add(b.arm.r.mul(blend.y)).add(c.arm.r.mul(blend.z))
    const micro = vec3(0, a.normal.y.sub(0.5), a.normal.x.sub(0.5))
      .mul(blend.x)
      .add(vec3(b.normal.x.sub(0.5), 0, b.normal.y.sub(0.5)).mul(blend.y))
      .add(vec3(c.normal.sub(0.5), 0).mul(blend.z))
    const chip = field(vec2(warp.y.mul(0.045), p.y.mul(0.087).add(warp.x.mul(0.013)))).gb.sub(0.5)
    const groove = smoothstep(0.002, 0.074, joint).mul(0.29).add(0.71)
    const base = stone.mul(pigment.mul(7.1).add(0.43)).mul(groove)
    const normal = N.add(micro.mul(2.21)).add(vec3(chip.x, chip.y, chip.x.negate()).mul(0.36))
    return { base, normal, occlusion: ao.mul(groove), roughness: float(0.79) }
  }
  function land() {
    return Fn(() => {
      const rock = cliff()
      const shore = atlas.layers.get('shore'),
        scree = atlas.layers.get('scree')
      if (!shore || !scree) return shade(rock.base, rock.normal, rock.occlusion, rock.roughness)
      const axis = vec2(p.x, p.z.negate())
      const angle = vec2(axis.x.mul(0.85).add(axis.y.mul(0.53)), axis.y.mul(0.85).sub(axis.x.mul(0.53)))
      const q = axis.mul(0.5).add(fine.rr.mul(0.008))
      const a = sample(shore, q)
      const b = sample(scree, angle.mul(0.334))
      const patch = field(p.xz.mul(0.024)).r
      const drift = smoothstep(
        0.26,
        0.72,
        patch.add(mottling.sub(0.51).mul(0.57)).add(b.arm.b.sub(0.5).mul(0.43)),
      ).mul(smoothstep(-0.32, 1.27, y).mul(0.63).add(0.37))
      const grains = mix(
        a.color.mul(vec3(0.76, 0.87, 1.04)),
        b.color.mul(vec3(0.26, 0.323, 0.39)),
        drift,
      ).mul(fine.r.mul(0.91).add(0.52))
      const slope = mix(
        a.normal.sub(0.5),
        vec2(
          b.normal.x.sub(0.5).mul(0.85).sub(b.normal.y.sub(0.5).mul(0.53)),
          b.normal.y.sub(0.5).mul(0.85).add(b.normal.x.sub(0.5).mul(0.53)),
        ),
        drift,
      )
      const beachN = N.add(vec3(slope.x, 0, slope.y.negate()).mul(2.38)).add(
        vec3(fleck.g.sub(0.5), 0, fleck.b.sub(0.5)).mul(0.28).mul(near),
      )
      const cliffWeight = smoothstep(0.53, 0.88, N.y)
        .oneMinus()
        .max(smoothstep(6, 16, y))
      const base = mix(grains, rock.base, cliffWeight)
      const occlusion = mix(mix(a.arm.r, b.arm.r, drift).mul(0.85), rock.occlusion, cliffWeight)
      return shade(base, mix(beachN, rock.normal, cliffWeight), occlusion, float(0.79))
    })()
  }
  function stone(id?: Block) {
    return Fn(() => {
      const scan = id && atlas.layers.get(id)
      if (!scan) {
        const rock = cliff()
        return shade(rock.base, rock.normal, rock.occlusion, rock.roughness)
      }
      const low = sample(scan, uv())
      const high = id && atlas.details.get(id)
      const m = high
        ? {
            color: mix(low.color, high.color.rgb, high.weight),
            normal: mix(low.normal, high.normal.rg, high.weight),
            arm: mix(low.arm, high.arm.rgb, high.weight),
          }
        : low
      const gradient = scanGradient(N, m.normal)
      const grain = vec3(fleck.g, fine.b, fleck.b).sub(0.5).mul(near.mul(0.26).add(0.06))
      const albedo = m.color
        .mul(id === 'crag' ? 0.78 : id === 'shard' || id === 'cinder' ? 0.66 : 1.06)
        .mul(mottling.mul(0.67).add(0.68))
        .mul(fine.r.mul(0.51).add(0.77))
      const normal = N.add(gradient.mul(1.12)).add(grain)
      return shade(albedo, normal, m.arm.r, m.arm.g.mul(0.82).add(0.06))
    })()
  }
  function columns() {
    return Fn(() => {
      const streak = field(vec2(p.z.add(p.x.mul(0.35)).mul(0.017), p.y.mul(0.0028)))
      const oxide = smoothstep(0.49, 0.68, streak.r.add(mottling.sub(0.5).mul(0.27)))
      const rock = cliff()
      const shadeBand = attribute('joint', 'float').mul(streak.r.mul(0.47).add(0.72))
      const base = mix(vec3(0.061, 0.071, 0.089), vec3(0.142, 0.11, 0.082), oxide)
        .mul(shadeBand)
        .mul(rock.base.mul(1.9).add(0.66))
      return shade(
        base,
        mix(N, rock.normal, float(0.33)),
        rock.occlusion.mul(shadeBand.min(1)),
        float(0.71),
      )
    })()
  }
  function pebble() {
    return Fn(() => {
      const pigment = attribute('mineral', 'vec3')
      const vein = field(warp.mul(0.32)).r
      const white = smoothstep(0.731, 0.78, vein).mul(0.28)
      const rough = fleck.r.mul(0.41).add(0.42)
      const base = pigment.mul(0.073).mul(vein.mul(0.97).add(0.55)).add(white)
      const bump = vec3(fleck.g, fleck.r, fleck.b).sub(0.5).mul(0.33)
      const lava = atlas.layers.get('lava')
      if (!lava) return shade(base, N.add(bump), N.y.mul(0.45).add(0.62).saturate(), rough)
      const k = N.abs().pow(3)
      const blend = k.div(k.x.add(k.y).add(k.z).max(0.001))
      const coord = p.mul(3.11)
      const a = sample(lava, coord.zy),
        b = sample(lava, coord.xz),
        c = sample(lava, coord.xy)
      const rock = a.color.mul(blend.x).add(b.color.mul(blend.y)).add(c.color.mul(blend.z))
      const cavity = a.arm.r.mul(blend.x).add(b.arm.r.mul(blend.y)).add(c.arm.r.mul(blend.z))
      const micro = vec3(0, a.normal.y.sub(0.5), a.normal.x.sub(0.5))
        .mul(blend.x)
        .add(vec3(b.normal.x.sub(0.5), 0, b.normal.y.sub(0.5)).mul(blend.y))
        .add(vec3(c.normal.sub(0.5), 0).mul(blend.z))
      const porous = field(warp.mul(4.29))
      const normal = N.add(bump).add(micro.mul(0.61))
      const grain = rock.mul(4.83).add(0.49).mul(porous.g.mul(0.62).add(0.68))
      return shade(base.mul(grain), normal, N.y.mul(0.45).add(0.66).saturate().mul(cavity), rough)
    })()
  }
  return { land, stone, pebble, columns }
}
