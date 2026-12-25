import { add, cross, scale, unit, type Vec } from './math'

export const lambert = (albedo: Vec) => scale(albedo, 1 / Math.PI)
export const cosinePdf = (cosine: number) => Math.max(cosine, 0) / Math.PI

export function cosineHemisphere(n: Vec, u: number, v: number): Vec {
  const tangent = unit(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n))
  const bitangent = cross(n, tangent)
  const r = Math.sqrt(u)
  const phi = 2 * Math.PI * v
  return add(
    scale(n, Math.sqrt(1 - u)),
    add(scale(tangent, r * Math.cos(phi)), scale(bitangent, r * Math.sin(phi))),
  )
}

// One sample from each technique. The ratio avoids overflow when a light is nearly edge-on.
export function powerWeight(pdf: number, other: number) {
  if (pdf === 0) return 0
  const ratio = other / pdf
  return 1 / (1 + ratio * ratio)
}
