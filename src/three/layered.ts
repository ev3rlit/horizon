import * as T from 'three/webgpu'
import { color, exp, float, mix, pow, smoothstep, texture, uniform, vec2 } from 'three/tsl'
import type { World } from '../engine/world'
import { mistPath } from './mist'

type V3 = T.Node<'vec3'>
type V2 = T.Node<'vec2'>
type Scalar = T.Node<'float'>

// A wind-advected layer lit from a second sample towards the sun. A point on
// the terrain and a sky ray both intersect the same layer in world metres.
// No screen history, volume integration pass or auxiliary render targets.
export function layeredWeather(
  world: World,
  noise: T.Texture,
  eye: V3,
  p: V3,
  ray: V3,
  distance: Scalar,
  sun: V3,
  mu: Scalar,
  wind: V2,
  clouds: Scalar,
  haze: Scalar,
) {
  const sky = color(world.environment.zenith),
    horizon = color(world.environment.horizon),
    solar = color(world.environment.sun)
  const deck = uniform(0),
    mist = uniform(new T.Vector3())
  const field = (uv: V2) => texture(noise, uv).r
  const threshold = float(0.758).sub(clouds.mul(0.475))
  const presence = smoothstep(0, 0.15, clouds)
  const towards = sun.xz.div(sun.y.max(0.04))
  const weather = (uv: V2) =>
    field(uv)
      .mul(0.73)
      .add(field(uv.mul(3.43)).mul(0.27))
  const light = solar.mul(pow(mu, 7).mul(0.29).add(pow(mu, 56).mul(0.68)).add(pow(mu, 540).mul(1.53)))
  const sunset = smoothstep(0.08, 0.38, sun.y).oneMinus()
  const air = mix(sky, horizon, float(0.54).add(sunset.mul(0.11)))
    .mul(0.75)
    .add(light.mul(0.34))
  function sunlight(q: V3) {
    const h = deck.sub(q.y)
    const uv = q.xz.add(towards.mul(h)).add(wind).mul(0.000093)
    const mass = weather(uv)
    const umbra = smoothstep(threshold.sub(0.048), threshold.add(0.097), mass)
    return float(1).sub(
      umbra
        .mul(0.864)
        .mul(presence)
        .mul(smoothstep(-40, 170, h)),
    )
  }
  function dome() {
    const elevation = ray.y.max(0)
    const depth = deck.sub(eye.y)
    const distance = depth.max(165).div(elevation.add(0.027))
    const uv = eye.xz.add(ray.xz.mul(distance)).add(wind).mul(0.000093)
    const offset = texture(noise, uv.mul(7.7)).rg.sub(0.5)
    const curl = offset.mul(0.009)
    const fine = field(uv.mul(12.6).add(curl))
    const speckle = field(uv.mul(40).add(offset.mul(0.134)))
    const m = weather(uv.add(curl)).add(fine.sub(0.5).mul(0.26)).add(speckle.sub(0.5).mul(0.088))
    const mass = m.sub(threshold)
    const mask = smoothstep(-0.05, 0.084, mass).mul(presence)
    // Optical thickness reduces the silver lining on the dark side.
    const ahead = weather(uv.add(sun.xz.mul(0.036)))
    const exposed = smoothstep(-0.09, 0.126, m.sub(ahead).sub(mass.mul(0.53)))
    const rim = smoothstep(0.008, 0.168, mass).oneMinus()
    const detail = fine.mul(0.41).add(speckle.mul(0.21)).add(0.69)
    const base = mix(sky.mul(0.49).add(horizon.mul(0.23)), horizon.mul(0.72), exposed)
    const lit = solar.mul(exposed.mul(0.58).add(rim.mul(0.45))).add(light.mul(rim.mul(1.1).add(0.24)))
    const cloud = base.add(lit).mul(detail)
    const airLight = horizon.mul(0.97).add(light.mul(0.4))
    const blend = exp(elevation.mul(-4.5))
    const gradient = mix(sky, horizon.mul(1.12), blend)
    const cirrus = field(uv.mul(vec2(0.72, 2.4)).add(fine.mul(0.058)))
    const veil = smoothstep(0.32, 0.83, cirrus).mul(clouds).mul(0.52)
    const clear = mix(gradient, horizon, veil)
      .add(light)
      .add(solar.mul(smoothstep(0.999941, 0.999976, mu)).mul(16))
    const fade = smoothstep(0.0, 0.104, elevation).mul(smoothstep(-80, 190, depth))
    const vapour = mix(cloud, airLight, exp(elevation.mul(-9.4)).mul(0.9))
    return mix(clear, vapour, mask.mul(fade))
  }
  function atmosphere(base: V3) {
    // Integral of exp(-height/H) over a segment with constant vertical
    // velocity. Evaluate from the lower endpoint so exp never overflows.
    // Use the first two terms of (1-exp(-x))/x near horizontal sightlines.
    const slope = eye.y
      .sub(p.y)
      .abs()
      .mul(1 / 610)
    const mean = mix(
      float(1).sub(slope.mul(0.5)),
      exp(slope.negate()).oneMinus().div(slope.max(0.0001)),
      smoothstep(0.001, 0.012, slope),
    )
    const density = exp(
      eye.y
        .min(p.y)
        .max(-350)
        .mul(-1 / 610),
    ).mul(mean)
    const weight = mistPath(eye.y.sub(mist.x).div(mist.y), p.y.sub(mist.x).div(mist.y)).weight
    const bank = weight.mul(mist.z).mul(0.00047)
    const optical = float(0.000062).add(density.mul(0.000123)).add(bank).mul(haze).mul(distance)
    const inscatter = mix(
      air,
      horizon.mul(0.93).add(light.mul(0.51)),
      smoothstep(1500, 14800, distance).mul(0.84),
    )
    return mix(inscatter, base, exp(optical.negate()))
  }
  return {
    dome,
    sunlight,
    atmosphere,
    update({ height, radius, density }: NonNullable<World['environment']['mist']>, base: number) {
      mist.value.set(height, radius, density)
      deck.value = base
    },
    dispose() {},
  }
}
