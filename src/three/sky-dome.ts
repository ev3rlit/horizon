import * as T from 'three/webgpu'
import {
  color,
  dot,
  exp,
  float,
  fwidth,
  mix,
  normalize,
  pow,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl'
import profiles from '../../assets/sky/sources.json'
import maritime from '../../assets/sky/overcast.jpg?url'
import broken from '../../assets/sky/cumulus.jpg?url'
import veil from '../../assets/sky/veiled.jpg?url'
import amber from '../../assets/sky/sunset.jpg?url'
import type { SkyChart } from './sky-light'
import type { World } from '../engine/world'

type V3 = T.Node<'vec3'>
type V2 = T.Node<'vec2'>
type Scalar = T.Node<'float'>

// A measured upper hemisphere, stored as square-root relative radiance.
// Its brightest longitude is centred. The shader places a single live
// solar disc and adapts the sky to the current sun elevation and weather.
export function upperSky(world: World) {
  const selected = world.environment.skylight
  if (!selected) return
  const src = { overcast: maritime, cumulus: broken, veiled: veil, sunset: amber }[selected]
  const { width, peakSine: sin } = profiles[selected]
  let chart!: T.Texture
  const ready = new Promise<void>((resolve, reject) => {
    chart = new T.TextureLoader().load(
      src,
      () => resolve(),
      undefined,
      () => reject(new Error('하늘의 상대 휘도 자료를 읽을 수 없습니다.')),
    )
    chart.colorSpace = T.NoColorSpace
    chart.wrapS = T.RepeatWrapping
    chart.flipY = false
  })
  function dome(ray: V3, sun: V3, mu: Scalar, wind: V2, clouds: Scalar, eye: V3, height: Scalar) {
    const sky = color(world.environment.zenith)
    const horizon = color(world.environment.horizon)
    const solar = color(world.environment.sun)
    const el = ray.y.saturate()
    const f = smoothstep(0.05, 0.32, sun.y).oneMinus()
    const gradient = mix(sky, horizon.mul(1.09), exp(el.mul(-5.36)))
    const light = solar.mul(pow(mu, 7).mul(0.265).add(pow(mu, 46).mul(0.59)).add(pow(mu, 420).mul(1.27)))
    const clear = gradient.add(light)
    const sunward = normalize(sun.xz)
    const east = vec2(sunward.y.negate(), sunward.x)
    const skyWind = wind.mul(0.000053).sin().mul(0.265)
    const drift = eye.xz
      .mul(1 / 7200)
      .sin()
      .mul(0.31)
      .add(skyWind)
    const slip = drift.mul(el.mul(el.oneMinus()).mul(smoothstep(0.77, 0.995, mu).oneMinus()))
    const axis = normalize(ray.add(vec3(slip.x, 0, slip.y)))
    const along = dot(axis.xz, sunward)
    const across = dot(axis.xz, east)
    const longitude = across
      .atan(along.add(0.000001))
      .mul(0.5 / Math.PI)
      .add(0.5 + 0.5 / width)
    // Pin the measured sun elevation to the current sun, preserving both
    // horizon and zenith. Limit anisotropy near the poles.
    const k = float(sin / (1 - sin))
      .mul(sun.y.oneMinus())
      .div(sun.y.max(0.02))
      .clamp(0.45, 2.1)
    const y = axis.y.saturate()
    const s = y
      .mul(k)
      .div(y.mul(k.sub(1)).add(1))
      .saturate()
    const latitude = s
      .asin()
      .mul(-2 / Math.PI)
      .add(1)
    // Differentiate the ray instead of the discontinuous wrapping longitude.
    const pixel = fwidth(axis)
      .length()
      .mul(width / (2 * Math.PI))
      .div(axis.xz.length().max(0.24))
    const measured = texture(chart, vec2(longitude, latitude)).level(pixel.max(1).log2()).rgb
    const radiance = measured.mul(measured).mul(8)
    const fill = horizon.mul(0.525).add(sky.mul(0.35))
    const white = mix(vec3(1), solar, f.mul(0.34))
    const deep = radiance.mul(fill).mul(white)
    const painted = mix(deep, gradient.mul(1.14), exp(el.mul(-14)).mul(0.69)).add(light.mul(0.39))
    const shroud = smoothstep(0, 0.23, clouds).mul(clouds.mul(0.16).add(0.836))
    const altitude = smoothstep(-1750, -120, height.sub(eye.y))
    const horizonLight = horizon.mul(0.93).add(light.mul(0.51))
    const corona = solar.mul(pow(mu, 5000)).mul(2)
    const disk = solar.mul(smoothstep(0.999971, 0.999991, mu)).mul(15)
    const sunlit = mix(clear, painted, shroud.mul(altitude))
    return mix(horizonLight, sunlit, smoothstep(-0.02, 0.063, el))
      .add(disk)
      .add(corona)
  }
  let sample: SkyChart | undefined
  // Downsample once, in the original square-root encoding, before
  // projecting the same map for illumination. No GPU readback.
  function lighting() {
    if (sample) return sample
    const size = new OffscreenCanvas(128, 32)
    const ctx = size.getContext('2d')
    if (!ctx || !chart.image) return
    ctx.drawImage(chart.image as HTMLImageElement, 0, 0, size.width, size.height)
    const pixels = ctx.getImageData(0, 0, size.width, size.height).data
    sample = { width: size.width, height: size.height, peakSine: sin, pixels }
    return sample
  }
  return {
    lighting,
    ready,
    dome,
    dispose() {
      chart.dispose()
    },
  }
}
