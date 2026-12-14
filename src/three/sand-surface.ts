import type * as T from 'three/webgpu'
import {
  attribute,
  color,
  dFdx,
  dFdy,
  dot,
  float,
  fwidth,
  mix,
  normalWorld,
  normalize,
  pow,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl'
import { windFrame } from '../engine/sand'
import type { Frame } from '../engine/time'
import type { World } from '../engine/world'
import type { localOcclusion } from './occlusion'

export type SandInspection = false | 'wind' | 'bed' | 'materials' | 'sediment' | 'relief'
type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>
type Wake = ReturnType<typeof localOcclusion>['wake']

// Oren–Nayar diffuse for loose grains (sigma in radians). Cancelling the
// tangent lengths leaves one bounded division, including at the zenith.
// 1/pi is already included in Astra's calibrated direct-light gain.
export function sandDiffuse(normal: V3, ray: V3, sun: V3) {
  const variance = 0.42 ** 2
  const a = 1 - variance / (2 * (variance + 0.33))
  const b = (0.45 * variance) / (variance + 0.09)
  const nl = dot(normal, sun).saturate()
  const nv = dot(normal, ray.negate()).saturate()
  const projected = dot(sun, ray.negate()).sub(nl.mul(nv)).max(0)
  return nl.mul(projected.mul(b).div(nl.max(nv).max(0.055)).add(a))
}

// All lengths are metres. Keep grain, bedform and drift coordinates
// independent: a gust must not scroll the bed, cracks or mineral bands.
export function sandSurface(
  world: World,
  noise: T.Texture,
  p: V3,
  ray: V3,
  sun: V3,
  drift: Scalar,
  lift: Scalar,
) {
  const dunes = world.terrain.elevation!.dunes!
  const d = windFrame(dunes.heading)
  const wind = vec2(d.x, d.z),
    cross = vec2(-d.z, d.x)
  const s = dot(p.xz, wind),
    t = dot(p.xz, cross)
  const n = normalWorld
  const k = uniform(1),
    strength = uniform(0),
    deposition = uniform(0),
    inspect = uniform(0)
  const shadow = attribute('windShadow', 'float')
  const change = dunes.bankHeight === undefined ? float(0) : attribute('sandChange', 'float')
  const accumulation = smoothstep(0.005, 0.5, change)
  const erosion = smoothstep(0.005, 0.29, change.negate())
  const facing = dot(n.xz, wind).negate()
  const field = texture(noise, vec2(s.mul(0.0081), t.mul(0.023)))
  const fans = texture(noise, vec2(s.mul(0.049), t.mul(0.084)))
  // Grain G/B are smooth 128-cell fields baked into the 512 tile.
  // Recover part of the detail attenuated by the bake before mipmapping.
  // The bias is restricted to grain normals and their correlated coverage.
  const grainBias = float(-0.75)
  const grainsAt = (uv: T.Node<'vec2'>) => texture(noise, uv).bias(grainBias)
  const grit = grainsAt(vec2(s.mul(1.06), t.mul(1.43)))
  const sunColor = color(world.environment.sun)
  let mask: V3 | undefined
  let layers: T.Node<'vec4'> | undefined
  function ground(supply: Scalar, wear: Scalar, wake?: Wake) {
    const free = supply.mul(wear.mul(-0.96).add(1)).mul(erosion.mul(-0.8).add(1)).saturate()
    const tail = wake?.amount ?? float(0)
    const lee = shadow.max(tail).saturate()
    const stoss = smoothstep(-0.22, 0.26, facing)
    const exposed = lee.mul(-0.95).add(1).mul(stoss.mul(0.64).add(0.36))
    const deflection = tail.mul(fans.r.sub(0.5)).mul(2.8)
    // Two trains with independently varying azimuth. Only the weaker
    // one reaches the slip face. Static domain noise causes terminations
    // without translating a periodic normal map across the ground.
    const base = s.mul(k)
    const meander = field.r
      .sub(0.5)
      .mul(42)
      .add(fans.r.sub(0.5).mul(8.6))
      .add(grit.r.sub(0.5).mul(0.22))
      .add(deflection)
    const a = base.add(t.mul(1.1)).add(meander)
    const b = base.mul(1.29).sub(t.mul(3.6)).add(meander.mul(0.76)).add(field.r.mul(8.5))
    const fork = smoothstep(0.34, 0.67, fans.r.mul(0.65).add(field.r.mul(0.35)))
    const amplitude = strength
      .mul(free)
      .mul(exposed)
      .mul(smoothstep(0.15, 0.58, field.r).mul(0.51).add(0.49))
    const cosine = dot(n, ray.negate()).saturate()
    const offset = dot(ray.xz, wind).div(cosine.max(0.23)).mul(amplitude).mul(0.107)
    function wave(phase: Scalar, carrier: Scalar) {
      // Square pixel grid: either axis aliases at pi radians per sample.
      // Summing both rates discards diagonal ripples too soon. Reserve a
      // small margin for the second axis and unresolved crosswind warp.
      // Differentiate the unwrapped carrier before the parallax shift.
      const x = dFdx(carrier).abs(),
        y = dFdy(carrier).abs()
      const footprint = x.max(y).add(x.min(y).mul(0.16)).add(fwidth(t).mul(0.85))
      const pass = smoothstep(0.94, Math.PI, footprint).oneMinus()
      const harmonic = smoothstep(0.44, Math.PI / 2, footprint).oneMinus()
      const angle = phase.sub(phase.cos().mul(offset).mul(pass))
      const height = angle.cos().mul(pass)
      const slope = angle.sin().add(angle.mul(2).add(0.93).sin().mul(0.36).mul(harmonic)).mul(pass)
      return { slope, height, pass }
    }
    const first = wave(a, base.add(t.mul(1.1))),
      second = wave(b, base.mul(1.29).sub(t.mul(3.6)))
    const ripple = mix(first.slope, second.slope, fork).mul(amplitude)
    const height = mix(first.height, second.height, fork).mul(amplitude)
    const ridge = wind.mul(ripple.mul(0.13)).add(cross.mul(ripple.mul(fork.mul(-0.026).add(0.009))))
    const bed = tail.mul(deposition).mul(free)
    const relief = wake ? ridge.add(wake.slope.mul(deposition).mul(free)) : ridge
    // Grazing light reaches the crests first. Apply the shadow only to
    // direct sunlight, with the same frequency cutoff as the normal.
    const low = smoothstep(0.05, 0.41, dot(n, sun)).oneMinus().mul(dot(sun.xz, wind).abs())
    const visibility = height.min(0).mul(low).mul(0.52).add(1).saturate()
    const pale = bed
      .mul(0.81)
      .add(shadow.mul(deposition).mul(free).mul(0.31))
      .add(accumulation.mul(free).mul(0.54))
    const gradient = vec3(relief.x, 0, relief.y)
    // Half-vector response and mip-filtered grain normals keep sparkle
    // confined to resolved sunlit sand. No frame-indexed noise.
    const grain = grit.gb.sub(0.5)
    const facet = normalize(n.add(gradient).add(vec3(grain.x, 0, grain.y).mul(0.76)))
    const half = normalize(sun.sub(ray).add(vec3(0, 0.00001, 0)))
    const aligned = pow(dot(facet, half).saturate(), 86)
    const coverage = smoothstep(0.48, 0.92, grit.r.mul(0.37).add(grit.g.mul(0.63)))
    const glint = aligned.mul(coverage).mul(free).mul(dot(facet, sun).saturate())
    const streak = texture(
      noise,
      vec2(s.sub(drift.mul(0.68)).mul(0.018), t.mul(0.19).add(fans.r.mul(0.44))),
    )
    const blowing = lift.mul(exposed).mul(free).mul(cosine.oneMinus())
    const sheet = smoothstep(0.54, 0.83, streak.r).mul(blowing)
    const scattering = sunColor.mul(glint.mul(0.51).add(sheet.mul(0.069)))
    const gain = height
      .mul(0.081)
      .sub(erosion.mul(0.108))
      .add(grit.r.sub(0.5).mul(0.078).mul(free))
      .add(1)
    // Diagnostic colours only. No lighting or atmospheric gradients.
    const resolved = mix(first.pass, second.pass, fork)
    mask = vec3(lee.mul(free), resolved.mul(amplitude).saturate(), blowing)
    return { gradient, pale, gain, visibility, scattering }
  }
  return {
    ground,
    grainsAt,
    deposition,
    setSubstrate(weights: T.Node<'vec4'>) {
      layers = weights
    },
    display(lit: V3) {
      if (!mask) return lit
      // Neutral ground is dark. Cyan is actual accretion, orange is scour.
      const delta = vec3(0.026, 0.032, 0.043)
        .add(vec3(1, 0.17, 0.012).mul(erosion))
        .add(vec3(0.01, 0.66, 1).mul(accumulation))
      let view = mix(mask, delta, inspect.sub(1).saturate())
      if (layers) {
        // Final pixel weights including the height blend. This is distinct
        // from the CPU survey's barycentric weights before surface detail.
        const pigments = vec3(0.97, 0.069, 0.023)
          .mul(layers.x)
          .add(vec3(0.005, 0.67, 0.85).mul(layers.y))
          .add(vec3(1, 0.64, 0.012).mul(layers.z))
          .add(vec3(0.46, 0.038, 0.89).mul(layers.w))
        const amount = attribute('sedimentChange', 'float')
        const flow = vec3(0.019, 0.024, 0.035)
          .add(vec3(1, 0.17, 0.012).mul(smoothstep(0, 1.7, amount.negate())))
          .add(vec3(0.01, 0.66, 1).mul(smoothstep(0, 1.7, amount)))
        const diffuse = dot(normalWorld, sun).saturate()
        const clay = vec3(0.64, 0.64, 0.64).mul(
          diffuse.mul(0.84).add(normalWorld.y.mul(0.115)).add(0.062),
        )
        view = mix(view, mix(pigments, flow, inspect.sub(3).saturate()), inspect.sub(2).saturate())
        view = mix(view, clay, inspect.sub(4).saturate())
      }
      return mix(lit, view, inspect.min(1))
    },
    update(frame: Frame, diagnostic: SandInspection) {
      const controls = frame.transport!
      k.value = (2 * Math.PI) / controls.rippleSpacing
      strength.value = controls.rippleStrength
      deposition.value = controls.deposition
      inspect.value =
        diagnostic === 'relief'
          ? 5
          : diagnostic === 'sediment'
            ? 4
            : diagnostic === 'materials'
              ? 3
              : diagnostic === 'bed'
                ? 2
                : diagnostic
                  ? 1
                  : 0
    },
  }
}
export type SandSurface = ReturnType<typeof sandSurface>
