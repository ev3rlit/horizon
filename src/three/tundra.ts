import type { Daylight } from './daylight'
import type { SandSurface } from './sand-surface'
import { localOcclusion } from './occlusion'
import type { PigmentNodes } from './pigments'
import * as T from 'three/webgpu'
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
import type { Frame } from '../engine/time'
import type { World } from '../engine/world'
import { surfaces, plane, strata } from './terrain-maps'
import { rangeGround, pathPaint } from './ranges'
import { uplandSurface } from './uplands'

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

export function tundra(
  world: World,
  noise: T.Texture,
  p: V3,
  ray: V3,
  sun: V3,
  irradiance: Scalar,
  palette: PigmentNodes,
  transport?: SandSurface,
  outdoor?: Daylight,
  scans?: import('./scan-pack').ScanLayers,
  movingAO?: Scalar,
) {
  const t = world.terrain
  const maps = surfaces(!!t.elevation?.dunes, t.elevation?.biome)
  const path = t.elevation?.trail && pathPaint(t.elevation.trail, p)
  const contacts = movingAO
    ? undefined
    : localOcclusion(
        t.elevation?.focus ?? [0, 0],
        p,
        undefined,
        transport ? t.elevation?.dunes?.heading : undefined,
        !!transport && !!world.rocks?.length,
      )
  const occlusion = movingAO ?? contacts!.ao
  const snowLine = uniform(t.snowLine),
    snowDrift = uniform(t.snowDrift ?? 0),
    bedding = uniform(new T.Vector3()),
    mineralAmount = uniform(t.strata?.strength ?? 0)
  const cover = uniform(0.7),
    wetness = uniform(0.5)
  const height = p.y.sub(world.water?.level ?? 0)
  const field = (uv: T.Node<'vec2'>) => texture(noise, uv)
  const panorama = color(world.environment.horizon)
  const sky = color(world.environment.zenith)
  const solar = color(world.environment.sun)
  // Oblique projection can collapse on a steep face when the slope points
  // back along the projection vector. Keep the outcrop field near vertical
  // and use the four directional projections below to define streaks.
  const projected = t.strata
    ? p.xz.add(vec2(p.y.mul(0.09), p.y.mul(-0.19)))
    : p.xz.add(vec2(p.y.mul(0.41), p.y.mul(0.83)))
  function ground(boulder: boolean) {
    if (t.elevation?.biome)
      return rangeGround({
        world,
        boulder,
        p,
        ray,
        sun,
        irradiance,
        maps,
        noise,
        palette,
        bedding,
        mineralAmount,
        cover,
        wetness,
        snowLine,
        snowDrift,
        ao: occlusion,
        transport,
        outdoor,
        scans,
        wake: contacts?.wake,
        trail: path?.mask,
      })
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
      .sub(smoothstep(snowLine.mul(0.35), snowLine.mul(0.35).add(650), p.y).mul(0.52))
    const moss = smoothstep(1.235, 1.48, growth)
      .mul(stoneZone)
      .mul(smoothstep(0.01, 0.52, bank))
      .mul(cover.mul(3).saturate())
    const sheltered = t.snowDrift !== undefined && !boulder ? attribute('shelter', 'float') : float(0)
    let ice = p.y.sub(snowLine).mul(0.0015).add(n.y.mul(0.6)).add(variation)
    if (t.snowDrift !== undefined) {
      // North-facing bowls retain drifts. The climate mask is independent
      // of the current time of day. Exposed crests and cliff faces shed snow.
      const retention = sheltered
        .mul(0.63)
        .sub(n.z.mul(0.24))
        .sub(boulder ? 0.342 : 0.158)
        .sub(smoothstep(0.45, 0.79, n.y).oneMinus().mul(0.49))
      ice = ice.add(retention.mul(snowDrift))
    }
    const snow = smoothstep(0.91, 1.1, ice)
    const wet = wetness
      .mul(0.7)
      .add(smoothstep(0.04, 1.02, bank).oneMinus().mul(0.65))
      .saturate()
    const herb = mix(
      color('#4e532a'),
      palette.high,
      smoothstep(0.27, 0.7, patch.r.mul(0.55).add(macro.r.mul(0.45))),
    )
    const stratum = p.y.mul(0.081).add(macro.r.mul(9)).add(p.x.mul(0.004)).sin()
    const basalt = palette.rock.mul(stratum.mul(0.093).add(1))
    let mineral = mix(basalt.mul(0.72), basalt, stoneZone).mul(wet.mul(-0.45).add(1))
    if (t.strata) {
      // A signed plane coordinate continues across valleys and cliffs.
      // Warp the outcrop at two scales so a layer can turn and pinch out.
      const bed = dot(p, bedding)
        .add(macro.r.sub(0.5).mul(1.73))
        .add(patch.r.sub(0.5).mul(0.29))
        .add(sheets.value.sub(0.465).mul(0.21))
        .add(fleck.r.sub(0.5).mul(0.065))
      const vein = field(
        vec2(
          bed.mul(0.091).add(macro.r.mul(0.158)),
          p.x.mul(0.00024).add(p.z.mul(0.00021)).add(patch.r.mul(0.077)),
        ),
      )
      const folded = bed
        .mul(2 * Math.PI)
        .sin()
        .mul(smoothstep(0.085, 0.42, fwidth(bed)).oneMinus())
      const deposit = vein.r
        .mul(0.43)
        .add(folded.mul(0.069))
        .add(macro.r.mul(0.31))
        .add(sheets.value.mul(0.07))
        .add(patch.r.mul(0.19))
      // Approximate downhill transport with four stationary anisotropic
      // projections. Rotating the UVs directly by each pixel's slope would
      // stretch the noise discontinuously when the surface normal turns.
      let scree: Scalar = float(0)
      if (!boulder) {
        let strength: Scalar = float(0.00001)
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 4
          const along = vec2(Math.cos(a), Math.sin(a))
          const across = vec2(-Math.sin(a), Math.cos(a))
          const w = pow(dot(n.xz, along).abs(), 8)
          const v = field(
            vec2(
              dot(p.xz, across)
                .mul(0.0116)
                .add(patch.r.mul(0.127))
                .add(macro.r.mul(0.18))
                .add(fleck.r.mul(0.019)),
              p.y.mul(0.00121).add(0.15 * i),
            ),
          )
          scree = scree.add(v.r.sub(0.5).mul(w))
          strength = strength.add(w)
        }
        scree = scree
          .div(strength)
          .mul(smoothstep(0.14, 0.54, n.xz.length()))
          .mul(0.62)
      }
      const pigment = mix(
        palette.oxide,
        palette.tuff,
        smoothstep(0.35, 0.635, deposit.add(scree.mul(0.55))),
      )
      const ash = smoothstep(
        0.182,
        0.325,
        macro.r.sub(patch.r).mul(0.38).add(vein.r.sub(0.5)).sub(scree.mul(0.64)),
      )
      const warm = mix(pigment, palette.ash, ash)
      const exposed = smoothstep(
        0.41,
        0.612,
        macro.r
          .mul(0.42)
          .add(patch.r.mul(0.25))
          .add(vein.r.mul(0.33))
          .add(n.y.mul(-0.12))
          .add(0.104)
          .add(scree.mul(0.26)),
      )
      const band = warm
        .mul(folded.mul(0.078).add(0.93).add(scree.mul(0.97)).max(0.21))
        .mul(wet.mul(-0.4).add(1))
      mineral = mix(mineral, band, exposed.mul(mineralAmount).mul(stoneZone))
    }
    const rock = mix(mineral, herb, moss)
    const base = mix(rock, color('#d0e0ef'), snow)
    const small = mix(mix(gravel.value, cracks.value, stoneZone), lichen.value, moss)
    let tone = small
      .sub(0.465)
      .mul(1.9)
      .add(sheets.value.sub(0.465).mul(1.52))
      .add(mid.value.sub(0.465).mul(1.35))
      .add(fleck.r.sub(0.5).mul(0.56))
      .add(patch.r.sub(0.5).mul(0.75))
      .mul(snow.mul(-0.61).add(1))
      .add(0.98)
      .clamp(0.17, 2.6)
    if (t.strata && !boulder) tone = mix(tone, float(1), mineralAmount.mul(0.36))
    const contact = boulder
      ? smoothstep(0.03, 0.38, positionGeometry.y).mul(0.68).add(0.32)
      : occlusion.mul(-0.79).add(1)
    let tint = base.mul(tone.mul(tone)).mul(contact)
    const local = mix(mix(gravel.gradient, cracks.gradient, stoneZone), lichen.gradient, moss)
    let grad = sheets.gradient.mul(0.63).add(mid.gradient.mul(1.38)).add(local.mul(1.98))
    if (t.strata && !boulder) grad = grad.mul(float(1).sub(mineralAmount.mul(0.41)))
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
      tint = mix(tint, palette.sand.mul(powder).mul(contact), sand)
    }
    if (path && !boulder) {
      const worn = smoothstep(0.56, 0.81, path.mask.add(fleck.r.sub(0.5).mul(0.27)))
      tint = mix(tint, palette.rock.mul(gravel.value.mul(2.74)).mul(contact), worn)
      grad = mix(grad, gravel.gradient.mul(1.5), worn)
    }
    if (outdoor) {
      const upper = smoothstep(0.73, 0.986, n.y.add(patch.r.sub(0.5).mul(0.18)))
      const loose = t.elevation?.dunes
        ? smoothstep(2.8, 25, bank).oneMinus().mul(upper)
        : smoothstep(0.78, 0.96, n.y)
            .mul(smoothstep(0.17, 0.7, patch.g))
            .max(stoneZone.oneMinus())
      const growth = moss.mul(porous.oneMinus()).mul(path ? path.mask.oneMinus() : float(1))
      return uplandSurface({
        layers: scans,
        daylight: outdoor,
        p,
        noise,
        sun,
        light: irradiance,
        pigment: tint,
        slope: grad,
        fill: mix(palette.rock, palette.high, 0.26),
        growth,
        snow,
        deposit: boulder ? float(0) : loose,
        wet: world.water ? wet.mul(porous.mul(-0.88).add(1)) : wetness.mul(0.49),
        contact,
        skyView: sheltered.mul(-0.26).add(1),
      })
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
    setContacts: contacts?.set,
    dispose() {
      path?.dispose()
      maps.dispose()
      contacts?.dispose()
    },
    update(frame: Frame) {
      snowLine.value = frame.snowLine
      snowDrift.value = frame.snowDrift
      const layers = frame.strata
      if (layers) {
        const a = (layers.heading * Math.PI) / 180
        const tilt = Math.tan((layers.dip * Math.PI) / 180)
        bedding.value.set(-Math.sin(a) * tilt, 1, Math.cos(a) * tilt).divideScalar(layers.period)
        mineralAmount.value = layers.strength
      }
      cover.value = frame.cover
      wetness.value = frame.wetness
    },
  }
}
