import type { BreakerMap } from './breakers'
import type { WaveField } from './swell'
import * as T from 'three/webgpu'
import {
  Fn,
  attribute,
  dot,
  float,
  fwidth,
  mix,
  normalize,
  positionLocal,
  pow,
  screenUV,
  smoothstep,
  texture,
  vec2,
  vec3,
  vec4,
  type reflector,
} from 'three/tsl'
import { riverOptics, waterFresnel, waterTransmittance, type RiverSource } from '../river-optics'
import { SurfaceMaterial } from '../surface-buffer'
import type { Daylight, Scalar, SeaInputs, V2 } from './light'

// Direction (degrees from landward), peak wavelength (m), amplitude (m),
// initial phase (rad). Each component uses its own dispersion relation.
const swell = [
  [-8, 25.1, 0.33, 2.8],
  [12, 15.4, 0.31, 0.84],
  [-19, 9.88, 0.16, 1.42],
  [2, 7.3, 0.129, 5.12],
  [27, 5.4, 0.089, 4.4],
  [-37, 3.62, 0.054, 0.57],
]
const windSea = [
  [21, 2.24, 0.069, 2.8],
  [-42, 1.81, 0.061, 5.3],
  [-19, 1.31, 0.064, 1.42],
  [34, 0.79, 0.059, 3],
  [-28, 0.46, 0.053, 1.2],
  [-7, 0.22, 0.039, 3.5],
  [53, 0.18, 0.033, 0.75],
  [-63, 0.096, 0.025, 1.9],
]

export function ocean(
  input: SeaInputs,
  day: Daylight,
  mirror: ReturnType<typeof reflector> | undefined,
  source: RiverSource | undefined,
  falloff: Scalar,
  waves?: WaveField,
  breakers?: BreakerMap,
) {
  const { world, p, ray, time, sun, shadow, shore, chop, distance, extinction, palette } = input
  const { field, air, warm, lit, aerial } = day
  const surf = world.render.coast?.surf !== false
  const level = world.water!.level
  const bed = attribute('bedHeight', 'float')
  const still = float(level).sub(bed)
  const shoal = smoothstep(0.05, 2.28, still)
  const gain = shoal.mul(0.47).add(0.49).mul(chop)
  function wave(q: V2, a: number, period: number, phase: number) {
    const k = (2 * Math.PI) / period
    const dir = vec2(Math.sin((a * Math.PI) / 180), Math.cos((a * Math.PI) / 180))
    const omega = Math.sqrt(9.81 * k)
    const t = dot(q, dir).mul(k).sub(time.mul(omega)).add(phase)
    return { dir, t, k }
  }
  // Displace the actual water grid. In the shallows the second harmonic
  // sharpens each crest. Attenuate frequencies above the grid's Nyquist
  // limit in the outer rings, retaining their slopes in the optical pass.
  const position = Fn(() => {
    const q = vec2(positionLocal.x, positionLocal.y.negate())
    const range = q.length()
    let height: Scalar = float(0)
    if (surf)
      for (const [a, period, amplitude, phase] of swell) {
        const { t } = wave(q, a, period, phase)
        const crest = t.sin()
        const weight = smoothstep(period * 4.1, period * 11.3, range).oneMinus()
        height = height.add(crest.add(crest.pow2().sub(0.5).mul(0.38)).mul(amplitude).mul(weight))
      }
    if (waves) {
      const swell = waves.large(q, true)
      const resolved = smoothstep(79, 244, range).oneMinus()
      height = height.mul(0.68).add(swell.z.mul(0.84).add(swell.w.mul(0.18)).mul(resolved))
    }
    const runup = shoal.oneMinus().mul(0.092)
    return vec3(positionLocal.xy, height.mul(gain).add(surf ? runup : 0))
  })()
  const water = new SurfaceMaterial('water')
  water.positionNode = position
  water.fragmentNode = Fn(() => {
    const xz = p.xz
    const depthBelow = p.y.sub(bed).max(0)
    const distortion = field(xz.mul(0.008).sub(time.mul(0.001))).rg.sub(0.5)
    const sweep = xz.add(distortion.mul(0.45))
    let slope: V2 = vec2(0)
    let height: Scalar = float(0)
    let wake: Scalar = float(0),
      wash: Scalar = float(0)
    if (surf)
      for (const [a, l, h, start] of swell) {
        const { dir, t, k } = wave(xz, a, l, start)
        const limit = smoothstep(0.8, 2.9, fwidth(t)).oneMinus()
        const crest = t.sin()
        const cosine = t.cos()
        const strength = limit.mul(h)
        height = height.add(crest.mul(strength))
        // Reconstruct the last two crest crossings at the advected point.
        // The phase offset is constant for each wave and needs no extra
        // texture nor time-dependent screen history after a cut or seek.
        const angle = (a * Math.PI) / 180
        const relative = Math.sqrt(9.81 * k) - k * (0.19 * Math.sin(angle) + 1.74 * Math.cos(angle))
        const previous = (age: number) =>
          crest
            .mul(Math.cos(relative * age))
            .add(cosine.mul(Math.sin(relative * age)))
            .mul(strength)
        wake = wake.add(previous(0.59))
        wash = wash.add(previous(1.38))
        const envelope = crest
          .mul(0.76)
          .add(1)
          .mul(cosine)
          .mul(k * h)
        slope = slope.add(dir.mul(envelope.mul(limit).mul(gain)))
      }
    if (surf)
      for (const [a, l, h, start] of windSea) {
        const { dir, t } = wave(sweep, a, l, start)
        const limit = smoothstep(0.71, 2.81, fwidth(t)).oneMinus()
        slope = slope.add(dir.mul(t.cos()).mul(h).mul(limit).mul(chop))
      }
    const packet = waves?.large(xz)
    const short = waves?.small(xz.add(distortion.mul(0.28)))
    if (packet && short) {
      const energy = field(xz.mul(0.0031).sub(time.mul(0.0011)))
        .r.mul(0.58)
        .add(0.68)
      const curl = packet.w.mul(0.73).add(0.98)
      const wind = chop.mul(energy).mul(shoal.mul(0.26).add(0.74))
      slope = slope
        .mul(0.59)
        .add(packet.xy.mul(curl).mul(gain).mul(0.93))
        .add(short.xy.mul(wind).mul(0.85))
      height = height.mul(0.64).add(packet.z.mul(0.88)).add(packet.w.mul(0.29)).add(short.z)
      // Restraining the filter in the transverse direction preserves the
      // elongated footprint of a distant glitter without sparkling aliases.
      const footprint = fwidth(xz.x).min(fwidth(xz.y)).max(0.025)
      const level = footprint.log2().clamp(-2, 4.99)
      const pixel = level.floor().exp2()
      const taps = (scale: Scalar) =>
        texture(input.noise, xz.sub(vec2(0, time.mul(1.3))).div(scale.mul(vec2(152, 231))))
          .level(float(0))
          .gb.sub(0.5)
      const distant = mix(taps(pixel), taps(pixel.mul(2)), level.fract())
      slope = slope.add(
        distant
          .mul(wind)
          .mul(smoothstep(0.012, 0.32, footprint))
          .mul(0.32),
      )
    }
    const flake = field(xz.mul(vec2(0.18, 0.385)).sub(vec2(time.mul(0.015), time.mul(0.057))))
    const riffle = field(xz.mul(vec2(0.036, 0.078)).add(distortion.mul(0.005)).sub(time.mul(0.023)))
    const wind = flake.gb
      .add(riffle.gb)
      .sub(1)
      .mul(surf ? 0.102 : 0)
      .mul(chop)
    const rough = slope.add(wind).mul(smoothstep(-0.43, 0.08, still).mul(0.45).add(0.55))
    const n = normalize(vec3(rough.x.negate(), 1, rough.y.negate()))
    const nv = dot(n, ray.negate()).saturate()
    const optics = source ? riverOptics(source, ray, n, depthBelow) : undefined
    const depth = optics?.depth ?? depthBelow
    const light = lit ? shadow : float(0)
    const facing = nv
      .pow2()
      .add(smoothstep(14, 236, distance).mul(0.038))
      .sqrt()
      .min(1)
    const fresnel = waterFresnel(facing)
    const shallow = smoothstep(0.05, 6, depth).oneMinus()
    const ridge = smoothstep(-0.31, 0.69, height)
    const scatter = mix(
      palette.water.rgb.mul(vec3(0.46, 0.57, 0.68)),
      vec3(0.011, 0.169, 0.191),
      shallow.mul(0.72).add(ridge.mul(0.28)),
    )
    const throughSun = pow(dot(sun, ray).saturate(), 5).mul(ridge.pow2())
    const medium = scatter
      .mul(light.mul(0.63).add(0.71))
      .add(vec3(0.012, 0.084, 0.065).mul(throughSun).mul(light))
    const sea = mix(medium, aerial(medium), float(0.72).add(smoothstep(610, 4500, distance).mul(0.28)))
    const through = optics
      ? mix(sea.mul(falloff), optics.transmitted, waterTransmittance(optics.path, extinction))
      : sea
    // The reflection is traced from the mirrored camera. Water tilt then
    // changes its lookup direction, never the position of a shoreline.
    const bent = vec2(dot(rough, vec2(ray.z, ray.x.negate())).mul(0.087), dot(rough, ray.xz).mul(0.39))
    if (mirror) {
      mirror.uvNode = screenUV
        .flipX()
        .add(bent.mul(smoothstep(0.008, 0.47, depth)))
        .clamp(0.002, 0.998)
      mirror.levelNode = smoothstep(6, 310, distance).mul(2.4).add(0.68)
    }
    const reflected = mirror ? mirror.rgb.min(vec3(1.78)) : air
    const reflection = mix(reflected, air.mul(0.72), float(0.08).add(ridge.mul(0.048)))
    const halfway = normalize(sun.sub(ray))
    const cosine = dot(n, halfway).saturate()
    const radial = dot(normalize(sun.xz), normalize(ray.xz)).saturate()
    const gleam = pow(cosine, 2170)
      .mul(26)
      .add(pow(cosine, 315).mul(1.73))
      .add(
        pow(radial, 106)
          .mul(0.21)
          .mul(smoothstep(0.08, 0.85, nv).oneMinus()),
      )
    const specular = warm.mul(gleam).mul(light)
    const waterLight = mix(through, reflection.mul(falloff), fresnel).add(specular)
    // Advect the lace in the breaker, then thin the backwash into
    // branching films. Depth includes opaque stones as well as the bed.
    const eddy = field(xz.mul(0.037).sub(vec2(0.001, time.mul(0.025))))
    const tide = vec2(time.mul(0.19), time.mul(1.74))
    const flow = xz.sub(tide)
    const largeEddy = vec2(eddy.r, field(xz.mul(0.047).add(0.62).sub(time.mul(0.023))).r).sub(0.5)
    const swirl = field(flow.mul(0.19).add(largeEddy.mul(0.12)))
    const phase = flow.add(largeEddy.mul(0.84)).add(swirl.rr.sub(0.5).mul(0.133)).add(rough.mul(0.061))
    const streak = field(phase.mul(vec2(0.065, 0.17)).add(largeEddy.mul(0.082)))
    const holes = field(phase.mul(0.137))
    const thin = field(phase.mul(0.43))
    const fizz = field(phase.mul(1.09))
    const d = breakers?.sample(xz) ?? float(16)
    const offshore = smoothstep(0.61, 3.8, still)
    const width = offshore.mul(2.5).add(0.56).mul(eddy.r.mul(0.85).add(0.46))
    const bank = d.div(width).add(largeEddy.y.mul(0.89)).add(swirl.r.sub(0.5).mul(0.55))
    const contact = smoothstep(0.014, 1.48, bank).oneMinus()
    const edge = depth.mul(1.59).add(eddy.r.mul(0.37)).add(swirl.r.mul(0.29))
    const impact = smoothstep(0.22, 0.85, edge).oneMinus()
    const shallowBreaker = smoothstep(0.38, 2.96, still).oneMinus()
    const curl = height.add(eddy.r.sub(0.5).mul(0.49)).add(rough.y.mul(0.65))
    const peak = smoothstep(0.58, 0.96, curl.add(shallowBreaker.mul(0.413)))
    const past = wake.mul(0.76).max(wash.mul(0.56))
    const backwash = smoothstep(0.16, 0.6, past.add(shallowBreaker.mul(0.19)))
      .mul(smoothstep(0.02, 0.3, depth))
      .mul(shallowBreaker.mul(0.52).add(0.17))
    const broken = smoothstep(0.01, 0.17, depth).oneMinus().mul(0.65)
    const whitecap = (packet ? packet.w.mul(0.77) : float(0)).add(curl.mul(0.43))
    const cap = smoothstep(0.56, 0.98, whitecap).mul(smoothstep(2.2, 6.4, still))
    const breakersHere = contact
      .mul(height.mul(0.34).add(0.82))
      .add(contact.mul(peak).mul(0.33))
      .saturate()
    const mass = impact
      .max(peak)
      .max(broken)
      .max(cap)
      .max(breakersHere)
      .max(backwash)
      .mul(surf ? 1 : 0)
    // In the wake of a breaker a sparse, streaked blanket of bubbles
    // survives after the smooth sheet is pulled apart by the undertow.
    const energy = mass
      .mul(0.81)
      .add(holes.r.sub(0.5).mul(0.62))
      .add(swirl.r.sub(0.5).mul(0.66))
      .add(streak.r.sub(0.5).mul(1.14))
      .saturate()
    const lacing = holes.a.mul(0.56).add(thin.a.mul(0.63)).add(fizz.a.mul(0.34)).add(thin.g.mul(0.25))
    const threads = holes.a.min(thin.a.mul(0.46)).mul(0.51)
    const film = smoothstep(-0.045, 0.288, lacing.add(threads).sub(energy.mul(0.513))).oneMinus()
    const froth = film
      .mul(0.69)
      .add(energy.mul(0.33))
      .mul(smoothstep(0.025, 0.69, mass))
      .saturate()
    const feather = smoothstep(0.14, 0.8, energy).mul(0.64).add(0.36)
    const fraction = froth
      .mul(feather)
      .mul(0.93)
      .mul(surf ? 1 : 0)
    const curls = mix(vec3(0.34, 0.45, 0.51), vec3(1.14, 1.24, 1.26), light).mul(
      fizz.g.mul(0.5).add(thin.b.mul(0.38)).add(holes.r.mul(0.63)).add(0.17),
    )
    const bubbles = mix(vec3(0.063, 0.236, 0.228), curls, smoothstep(0.035, 0.77, fraction))
    const foam = aerial(bubbles).mul(falloff)
    const coverage = smoothstep(0, shore.mul(0.154).add(0.005), depth)
    const alpha = optics ? coverage : coverage.mul(fresnel.max(smoothstep(0, 0.86, depth)).max(fraction))
    const entrained = vec3(0.041, 0.178, 0.149)
      .mul(light.mul(0.67).add(0.31))
      .mul(backwash.mul(0.68).add(peak.mul(0.33)))
      .mul(surf ? 1 : 0)
    const result = mix(waterLight.add(entrained), foam, fraction)
    return vec4(source ? result.mul(alpha) : result, alpha)
  })()
  if (source) {
    water.blending = T.NoBlending
    water.depthTest = false
  } else water.transparent = true
  water.depthWrite = false
  return water
}
