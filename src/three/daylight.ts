import * as T from 'three/webgpu'
import { color, dot, float, normalize, pow, smoothstep, uniform, vec3 } from 'three/tsl'
import { type Frame } from '../engine/time'
import type { World } from '../engine/world'
import { daylightSky, daylightPower, skyCoefficients, type SkyChart } from './sky-light'

type RGB = T.Node<'vec3'>
type Scalar = T.Node<'float'>

type Surface = {
  albedo: RGB
  normal: RGB
  geometric: RGB
  roughness: Scalar
  diffuse: Scalar
  light: Scalar
  skyView: Scalar
  ground: RGB
  ao: Scalar
  returned?: Scalar
  glints?: RGB
  // Fraction of continuous reflective surface. Snow grains, spongy moss
  // and loose porous ground break up a long grazing reflection.
  film?: Scalar
}

// Linear space. 'key' is normal-incidence irradiance divided by pi, in
// the same relative exposure units as the measured dome. The atmosphere
// and the display transform are each applied once, after the surface.
export function daylight(
  world: World,
  sun: RGB,
  ray: RGB,
  chart?: () => SkyChart | undefined,
  transport?: T.Node<'vec4'>,
) {
  const coeffs = skyCoefficients()
  const c = coeffs.map((v) => uniform(v))
  const power = uniform(new T.Vector3(1, 1, 1))
  const exposure = new T.Vector3()
  const solar = color(world.environment.sun)
  const air = smoothstep(0.02, 0.45, sun.y)
  const key = solar.mul(air.mul(1.58).add(2.38)).mul(power.x)
  const irradiance = (n: RGB) => {
    const { x, y, z } = n
    return c[0]
      .add(c[1].mul(x))
      .add(c[2].mul(y))
      .add(c[3].mul(z))
      .add(c[4].mul(x.mul(y)))
      .add(c[5].mul(y.mul(z)))
      .add(c[6].mul(z.mul(x)))
      .add(c[7].mul(x.mul(x).sub(z.mul(z))))
      .add(c[8].mul(y.mul(y).mul(3).sub(1)))
      .max(vec3(0))
      .mul(power.y)
  }
  const overhead = c[0].add(c[2]).add(c[8].mul(2)).max(vec3(0)).mul(power.y)
  function illuminate({
    albedo,
    normal: n,
    geometric: g,
    roughness,
    diffuse,
    light,
    skyView,
    ground,
    ao,
    returned,
    glints,
    film,
  }: Surface) {
    const nv = dot(n, ray.negate()).clamp(0.035, 1)
    const nl = dot(n, sun).saturate()
    const h = normalize(sun.sub(ray).add(vec3(0, 0.00001, 0)))
    const nh = dot(n, h).saturate()
    const vh = dot(sun, h).saturate()
    const a = roughness.clamp(0.38, 1).pow(2)
    const a2 = a.mul(a)
    // Isotropic GGX, height-correlated Smith visibility and Schlick
    // Fresnel. Retain the pi in D in the incident flux instead.
    const d = nh.mul(nh).mul(a2.sub(1)).add(1)
    const distribution = a2.div(d.mul(d))
    const smith = (x: Scalar) => x.mul(x).mul(a2.oneMinus()).add(a2).sqrt()
    const masking = float(0.5).div(
      nl
        .mul(smith(nv))
        .add(nv.mul(smith(nl)))
        .max(0.001),
    )
    const dielectric = pow(vh.oneMinus(), 5).mul(0.964).add(0.036)
    const fresnel = film ? dielectric.mul(film) : dielectric
    const spec = distribution.mul(masking).mul(fresnel).mul(nl)
    // Large normal-map slopes on the far side of a silhouette cannot
    // expose the whole solar disc. Fade them below the macro tangent.
    const terminator = smoothstep(-0.093, 0.126, dot(g, sun))
    const aperture = nl.add(ao.mul(ao).mul(1.67)).sub(0.6).saturate()
    const direct = key.mul(light).mul(terminator).mul(aperture.mul(0.68).add(0.32))
    const base = albedo.clamp(0, 0.96)
    const sunlit = base.mul(fresnel.oneMinus()).mul(diffuse).add(spec).mul(direct)
    const viewSky = skyView.saturate()
    const sky = irradiance(n).mul(viewSky).mul(ao)
    // Lower-hemisphere bounce from a sand or gravel floor, plus the
    // sunlit face across the valley where a horizon survey is available.
    const below = n.y.oneMinus().mul(0.5)
    const bank = returned ?? below.mul(sun.y).mul(light.mul(0.82).add(0.18))
    const floorSky = overhead.mul(below.add(viewSky.oneMinus().mul(0.42)))
    const bounce = floorSky.add(key.mul(bank)).mul(ground).mul(ao).mul(power.z)
    const facing = pow(nv.oneMinus(), 4)
    const reflection = facing.mul(roughness.oneMinus()).mul(0.21).add(0.018)
    const sheen = film ? reflection.mul(film) : reflection
    const incident = sky.add(bounce)
    // Negative alpha is a ray miss, possible at a subpixel MSAA edge.
    const transfer = transport
      ? transport.a.lessThan(0).select(incident, transport.rgb.mul(ao.sqrt()))
      : incident
    const indirect = base.mul(0.96).add(sheen).mul(transfer)
    const lit = sunlit.add(indirect)
    return glints ? lit.add(glints.mul(power.x).mul(terminator)) : lit
  }
  let previous = ''
  return {
    illuminate,
    direct: power.x,
    sky: power.y,
    update(frame: Frame) {
      const e = frame.environment
      const { direct, sky, bounce } = daylightPower(frame)
      power.value.set(direct, sky, bounce)
      const key = e.azimuth + '/' + e.elevation + '/' + e.clouds
      if (previous === key) return
      previous = key
      daylightSky(coeffs, frame, chart?.())
      // In the analytic alpine and mesa domes a dark zenith sits above
      // broad banks of bright haze. Account for horizon fill from the
      // adjacent valley walls in the constant irradiance term.
      if (!world.terrain.elevation) {
        const horizon = new T.Color(e.horizon)
        exposure.set(horizon.r, horizon.g, horizon.b)
        coeffs[0].addScaledVector(exposure, 0.17 + 0.31 * e.clouds)
      }
    },
  }
}
export type Daylight = ReturnType<typeof daylight>
