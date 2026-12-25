import type * as T from 'three/webgpu'
import {
  Fn,
  color,
  dot,
  exp,
  float,
  mix,
  normalize,
  pow,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl'
import type { World } from '../../../packages/engine/src/world'
import type { PigmentNodes } from '../pigments'

export type V3 = T.Node<'vec3'>
export type V2 = T.Node<'vec2'>
export type Scalar = T.Node<'float'>
export type SeaInputs = {
  world: World
  noise: T.Texture
  palette: PigmentNodes
  p: V3
  ray: V3
  sun: V3
  shadow: Scalar
  distance: Scalar
  time: Scalar
  drift: Scalar
  haze: Scalar
  clouds: Scalar
  chop: Scalar
  shore: Scalar
  extinction: V3
}
export function daylight(input: SeaInputs) {
  const { world, p, ray, sun, distance, noise, drift, shadow, haze, clouds } = input
  const { zenith, horizon, sun: tint } = world.environment
  const lit = world.render.coast?.sunlight !== false
  const field = (q: V2) => texture(noise, q)
  const blue = color(zenith).rgb
  const air = color(horizon).rgb
  const warm = color(tint).rgb
  const direct = lit ? warm.mul(shadow).mul(4.8) : vec3(0)
  const forward = dot(ray, sun).saturate()
  const lobe = lit ? pow(forward, 8).mul(0.19).add(pow(forward, 72).mul(0.29)) : float(0.02)
  const mistColor = air.mul(vec3(0.67, 0.72, 0.78)).add(warm.mul(lobe))
  function aerial(base: V3) {
    if (world.render.passes?.atmosphere === false) return base
    const spray = exp(p.y.max(0).mul(-0.072))
    const scattering = field(p.xz.mul(0.0018).sub(vec2(drift.mul(0.00019), 0))).r
    const depth = haze
      .mul(distance)
      .mul(float(0.00105).add(spray.mul(scattering.mul(0.0015).add(0.00024))))
    const T = exp(depth.negate())
    return mix(mistColor, base, T)
  }
  function sky() {
    return Fn(() => {
      const altitude = ray.y.max(0.001)
      const angle = ray.sub(sun).length().max(0.0004)
      const e = altitude.add(0.048)
      const scatter = mix(air.mul(0.94), blue.mul(1.07), exp(altitude.mul(-6.1)).oneMinus())
      const warmEdge = warm.mul(pow(altitude.oneMinus(), 13)).mul(0.28)
      const sky = scatter.add(warmEdge).add(warm.mul(lobe))
      // Two winds at different altitudes. Project along the view ray to
      // keep the shapes stationary in world angles through a camera turn.
      const q = ray.xz
        .div(e)
        .mul(vec2(0.1, 0.065))
        .sub(vec2(drift.mul(0.000056), drift.mul(0.000018)))
      const warp = vec2(field(q.mul(0.65)).r, field(q.mul(0.66).add(0.42)).r).sub(0.5)
      const u = q.add(warp.mul(0.097))
      const stratus = (x: V2) =>
        field(x)
          .r.mul(0.59)
          .add(field(x.mul(2.31)).r.mul(0.25))
          .add(field(x.mul(7.5)).r.mul(0.11))
          .add(field(x.mul(24.8)).r.mul(0.05))
      const body = stratus(u)
      const base = float(0.677).sub(clouds.mul(0.412))
      const mass = smoothstep(base.sub(0.009), base.add(0.105), body)
      const cover = mass
        .mul(smoothstep(0.004, 0.078, altitude))
        .mul(smoothstep(0, 0.14, clouds))
        .mul(smoothstep(0.046, 0.135, angle))
        .mul(0.89)
      const transmittance = stratus(u.add(sun.xz.mul(0.011)))
      const light = smoothstep(base.sub(0.038), base.add(0.16), transmittance).oneMinus()
      const rim = pow(mass.oneMinus(), 2.8).mul(1.3).add(0.31)
      const cloud = mix(vec3(0.208, 0.294, 0.41), air.mul(1.16), light).add(
        warm.mul(rim.add(light.mul(0.48))).mul(lobe.add(0.35)),
      )
      const streak = field(q.mul(vec2(0.19, 1.03)).add(warp.mul(0.06))).r
      const veil = smoothstep(0.536, 0.79, streak)
        .mul(0.35)
        .mul(clouds)
        .mul(smoothstep(0.04, 0.3, altitude))
      const dome = mix(mix(sky, air.mul(1.37), veil), cloud, cover)
      if (!lit) return dome
      // The solar disk is resolved in angular units. The radial lobe
      // and aperture spikes share its occlusion at the skyline.
      const disc = smoothstep(0.00405, 0.00575, angle).oneMinus().mul(122)
      const halo = float(0.000975)
        .div(angle.pow2().add(0.000056))
        .add(exp(angle.mul(-10)).mul(0.37))
      const right = normalize(sun.cross(vec3(0, 1, 0)))
      const offset = vec2(dot(right, ray), dot(right.cross(sun), ray))
      let spokes: Scalar = float(0)
      for (let k = 0; k < 5; k++) {
        const a = (k * Math.PI) / 5 + 0.095
        const d = dot(offset, vec2(Math.cos(a), Math.sin(a))).abs()
        spokes = spokes.add(exp(d.div(angle.mul(0.009).add(0.00073)).negate()))
      }
      const burst = spokes
        .mul(exp(angle.mul(-27)))
        .mul(3.5)
        .mul(forward)
      return dome.add(warm.mul(halo.add(burst))).add(vec3(1, 0.96, 0.84).mul(disc))
    })()
  }
  return { lit, field, blue, air, warm, direct, forward, sky, aerial, mistColor }
}
export type Daylight = ReturnType<typeof daylight>
