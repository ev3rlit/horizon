import { Color, Vector3 } from 'three/webgpu'
import { smooth, defaultLighting, type Frame } from '../engine/time'

// Use the same white point for both the integrated dome and the
// secondary rays. The highland skies use a dimmer exposure at ground.
export function daylightPower(frame: Frame) {
  const e = frame.environment.lighting ?? defaultLighting
  return frame.transport ? e : { direct: e.direct, sky: 1.36 * e.sky, bounce: 1.17 * e.bounce }
}

// Cosine-convolved upper hemisphere in the first nine real spherical
// harmonics. Coefficients include the Lambert 1 / pi and the inverse
// squared length of each (unnormalised) basis function. The solar disc
// is integrated explicitly by the BRDF, so it must stay out of the sky.
export function skyCoefficients() {
  return Array.from({ length: 9 }, () => new Vector3())
}
type Sky = ReturnType<typeof skyCoefficients>
export type SkyChart = { pixels: Uint8ClampedArray; width: number; height: number; peakSine: number }

export function projectSky(coeffs: Sky, sample: (direction: Vector3, radiance: Vector3) => void) {
  const v = new Vector3()
  const L = new Vector3()
  const rows = 12,
    cols = 32
  for (const c of coeffs) c.setScalar(0)
  // Uniform steps in sin(elevation) give equal solid angles.
  for (let j = 0; j < rows; j++) {
    const y = (j + 0.5) / rows
    const radius = Math.sqrt(1 - y * y)
    for (let i = 0; i < cols; i++) {
      const theta = (2 * Math.PI * (i + 0.5)) / cols
      const x = Math.sin(theta) * radius,
        z = Math.cos(theta) * radius
      sample(v.set(x, y, z), L)
      L.multiplyScalar(0.5 / (rows * cols))
      coeffs[0].add(L)
      coeffs[1].addScaledVector(L, 2 * x)
      coeffs[2].addScaledVector(L, 2 * y)
      coeffs[3].addScaledVector(L, 2 * z)
      coeffs[4].addScaledVector(L, 3.75 * x * y)
      coeffs[5].addScaledVector(L, 3.75 * y * z)
      coeffs[6].addScaledVector(L, 3.75 * z * x)
      coeffs[7].addScaledVector(L, (15 / 16) * (x * x - z * z))
      coeffs[8].addScaledVector(L, (5 / 16) * (3 * y * y - 1))
    }
  }
  return coeffs
}

// Match the static part of upperSky including its angular warp. Wind and
// small cloud parallax move the picture, not the diffuse irradiance lobes.
export function daylightSky(out: Sky, frame: Frame, chart?: SkyChart) {
  return projectSky(out, skyRadiance(frame, chart))
}
export function skyRadiance(frame: Frame, chart?: SkyChart) {
  const { environment: e, sun } = frame
  const sky = new Color(e.zenith),
    horizon = new Color(e.horizon),
    solar = new Color(e.sun)
  const light = new Vector3(...sun)
  const inv = 1 / Math.max(Math.hypot(light.x, light.z), 0.001)
  const shroud = smooth(0, 0.23, e.clouds) * (0.836 + 0.16 * e.clouds)
  const dusk = 1 - smooth(0.05, 0.32, light.y)
  const tilt = chart
    ? Math.max(
        0.45,
        Math.min(
          2.1,
          ((chart.peakSine / (1 - chart.peakSine)) * (1 - light.y)) / Math.max(0.02, light.y),
        ),
      )
    : 1
  const cover = chart ? shroud : e.clouds * 0.6
  return (v: Vector3, L: Vector3) => {
    const mu = Math.max(0, v.dot(light))
    const glow = 0.265 * mu ** 7 + 0.59 * mu ** 46 + 1.27 * mu ** 420
    const air = Math.exp(-v.y * 5.36)
    const horizonMix = 1 - smooth(-0.02, 0.063, v.y)
    const mix = Math.exp(-14 * v.y) * 0.69
    let k = 0
    if (chart) {
      const along = (v.x * light.x + v.z * light.z) * inv
      const east = (v.z * light.x - v.x * light.z) * inv
      const u = Math.atan2(east, along) / (2 * Math.PI) + 0.5
      const r = 1 - (Math.asin((v.y * tilt) / (1 + v.y * (tilt - 1))) * 2) / Math.PI
      k =
        ((Math.floor(u * chart.width) % chart.width) +
          Math.min(chart.height - 1, Math.floor(r * chart.height)) * chart.width) *
        4
    }
    const channel = (i: number, a: number, b: number, s: number) => {
      const gradient = a * (1 - air) + b * (1.09 * air)
      const clear = gradient + s * glow
      const deep = chart
        ? (chart.pixels[k + i] / 255) ** 2 * 8 * (b * 0.525 + a * 0.35) * (1 + (s - 1) * dusk * 0.34)
        : b * 0.48
      const over = deep * (1 - mix) + gradient * 1.14 * mix + s * glow * 0.39
      return (
        ((1 - cover) * clear + over * cover) * (1 - horizonMix) +
        (b * 0.93 + s * glow * 0.51) * horizonMix
      )
    }
    L.set(
      channel(0, sky.r, horizon.r, solar.r),
      channel(1, sky.g, horizon.g, solar.g),
      channel(2, sky.b, horizon.b, solar.b),
    )
  }
}
