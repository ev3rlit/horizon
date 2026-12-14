import * as T from 'three/webgpu'
import { color, exp, float, mix, pow, smoothstep, texture, uniform, vec2 } from 'three/tsl'
import type { World } from '../engine/world'
import { mistPath } from './mist'
import { upperSky } from './sky-dome'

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
  const cap = upperSky(world)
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
    if (cap) return cap.dome(ray, sun, mu, wind, clouds, eye, deck)
    // Intersect two levels of a curved cloud deck. The rational form
    // 2h / (sin(e) + sqrt(sin(e)^2 + 2h/R)) stays finite at the horizon.
    const elevation = ray.y.max(0)
    const depth = deck.sub(eye.y)
    const h = depth.max(55)
    const project = (altitude: Scalar) => {
      const travel = altitude.mul(2).div(
        elevation.add(
          elevation
            .mul(elevation)
            .add(altitude.mul(2 / 2800000))
            .sqrt(),
        ),
      )
      return eye.xz.add(ray.xz.mul(travel)).add(wind).mul(0.000093)
    }
    const uv = project(h)
    const high = project(h.add(237))
    const shear = texture(noise, uv.mul(3.6)).rg.sub(0.5)
    const curl = shear.mul(vec2(0.042, 0.011))
    const lower = uv.add(curl)
    const billow = field(lower.mul(8.4))
    const small = field(lower.mul(31.3).add(shear.mul(0.079)))
    const shreds = billow.sub(0.5).mul(0.295).add(small.sub(0.5).mul(0.115))
    const foundation = weather(lower)
    const mass = foundation.add(shreds).sub(threshold)
    const cover = smoothstep(-0.022, 0.062, mass)
    // Estimate self-shadow in the horizontal sun direction. Work with
    // optical thickness so the bright rim only survives at the thin edge.
    const across = sun.xz.mul(0.024)
    const ahead = weather(lower.add(across))
    const edge = field(lower.add(across.mul(0.27)).mul(8.4))
    const face = foundation.sub(ahead).add(billow.sub(edge).mul(0.32))
    const dark = smoothstep(-0.107, 0.149, mass.sub(face.mul(1.26)))
    const rim = smoothstep(-0.016, 0.116, mass).oneMinus()
    const highMass = weather(high).add(shreds.mul(0.69)).sub(threshold)
    const tops = smoothstep(0.002, 0.09, highMass)
    const thinLight = smoothstep(-0.095, 0.118, highMass.sub(face.mul(0.45))).oneMinus()
    const density = cover.add(tops.mul(cover.oneMinus()))
    const side = mix(thinLight, dark.oneMinus(), cover)
    const inner = sky.mul(0.44).add(horizon.mul(0.135))
    const fill = horizon.mul(0.32).add(solar.mul(0.82))
    const bright = mix(inner, fill, side)
    const glowing = rim.mul(0.93).add(side.mul(0.29))
    const fringe = solar.mul(glowing.mul(0.72)).add(light.mul(glowing.mul(1.44).add(0.054)))
    const detail = billow.mul(0.46).add(small.mul(0.24)).add(0.662)
    const vapour = bright.add(fringe).mul(detail)
    const airLight = horizon.mul(0.97).add(light.mul(0.47))
    const blend = exp(elevation.mul(-6.7))
    const gradient = mix(sky, horizon.mul(1.07), blend)
    const cirrus = field(high.mul(vec2(0.43, 2.7)).add(billow.mul(0.042)))
    const veil = smoothstep(0.27, 0.88, cirrus).mul(clouds).mul(0.21)
    const clear = mix(gradient, horizon, veil)
      .add(light)
      .add(solar.mul(smoothstep(0.999941, 0.999976, mu)).mul(18))
    const fade = smoothstep(0.0, 0.074, elevation).mul(smoothstep(-80, 190, depth))
    const cloud = mix(vapour, airLight, exp(elevation.mul(-9.4)).mul(0.92))
    return mix(clear, cloud, density.mul(fade).mul(presence))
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
    lighting: cap?.lighting,
    ready: cap?.ready,
    dispose() {
      cap?.dispose()
    },
  }
}
