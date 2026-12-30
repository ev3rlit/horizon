import { add, cross, dot, normalize, scaleVector as scale, subtract } from '../../engine'
import type { Vec3 } from '../../scene/types'

/** Direction at a prescribed cosine in the tangent frame. Also used to sample a sun disk. */
export function around(n: Vec3, cosine: number, phase: number): Vec3 {
  const tangent = normalize(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n))
  const bitangent = cross(n, tangent)
  const radius = Math.sqrt(Math.max(0, 1 - cosine * cosine))
  const phi = phase * (2 * Math.PI)
  return add(
    scale(n, cosine),
    add(scale(tangent, radius * Math.cos(phi)), scale(bitangent, radius * Math.sin(phi))),
  )
}

export const product = (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]]

export type Scatter = Readonly<{
  base: Vec3
  metallic: number
  roughness: number
  lambert: boolean
}>

const alpha2 = (s: Scatter) => Math.max(0.045, s.roughness) ** 4
const reflectionChance = (s: Scatter) => (s.lambert ? 0 : (1 + s.metallic) * 0.5)

/** Equal-area square-to-disk map followed by projection onto the cosine
 * hemisphere. Keeping inputs near each other local avoids a polar seam. */
export function cosineHemisphere(normal: Vec3, u: number, v: number) {
  const x = 2 * u - 1,
    y = 2 * v - 1
  if (x === 0 && y === 0) return normal
  const horizontal = Math.abs(x) > Math.abs(y)
  const r = horizontal ? x : y
  const theta = horizontal ? y / x : 2 - x / y
  return around(normal, Math.sqrt(Math.max(0, 1 - r * r)), theta / 8 + (r < 0 ? 0.5 : 0))
}

/** BRDF times projected area, and the *mixture* density in solid angle.
 * Incoming and outgoing both point away from the surface. */
export function evaluateScatter(s: Scatter, normal: Vec3, outgoing: Vec3, incoming: Vec3) {
  const nl = dot(normal, incoming),
    nv = dot(normal, outgoing)
  if (nl <= 0 || nv <= 0) return null
  const cosine = nl / Math.PI
  if (s.lambert) return { value: scale(s.base, cosine), pdf: cosine }
  const h = normalize(add(incoming, outgoing))
  const nh = Math.min(1, dot(normal, h)),
    vh = Math.min(1, dot(outgoing, h))
  if (nh <= 0 || vh <= 0) return null
  const a2 = alpha2(s)
  const distribution = a2 / (Math.PI * (1 + (a2 - 1) * nh * nh) ** 2)
  const visible =
    0.5 / (nl * Math.sqrt(a2 + (1 - a2) * nv * nv) + nv * Math.sqrt(a2 + (1 - a2) * nl * nl))
  const fresnel = (1 - vh) ** 5
  const diff = cosine * (1 - s.metallic),
    spec = nl * distribution * visible
  const channel = (base: number) => {
    const f0 = 0.04 * (1 - s.metallic) + base * s.metallic
    const f = f0 + (1 - f0) * fresnel
    return diff * base * (1 - f) + spec * f
  }
  const p = reflectionChance(s)
  const value: Vec3 = [channel(s.base[0]), channel(s.base[1]), channel(s.base[2])]
  return { value, pdf: (1 - p) * cosine + (p * distribution * nh) / (4 * vh) }
}

/** Sample the full GGX normal distribution. Reflections below the surface
 * are rejected without resampling, so the evaluation PDF stays unchanged. */
export function sampleScatter(
  s: Scatter,
  normal: Vec3,
  outgoing: Vec3,
  branch: number,
  u: number,
  v: number,
) {
  const specular = branch < reflectionChance(s)
  let direction: Vec3
  if (specular) {
    const h = around(normal, Math.sqrt((1 - u) / (1 - u + alpha2(s) * u)), v)
    const vh = dot(outgoing, h)
    if (vh <= 0) return null
    direction = subtract(scale(h, 2 * vh), outgoing)
  } else direction = cosineHemisphere(normal, u, v)
  const result = evaluateScatter(s, normal, outgoing, direction)
  if (!result || result.pdf <= 0) return null
  return { direction, specular, pdf: result.pdf, weight: scale(result.value, 1 / result.pdf) }
}

/** Power heuristic, with no division by a squared density near grazing angles. */
export const mis = (pdf: number, other: number) => (pdf <= 0 ? 0 : 1 / (1 + (other / pdf) ** 2))
