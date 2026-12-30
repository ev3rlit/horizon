import type { RawFilm } from '../types'
import { luminance, type Layers } from './temporal'

/** Separable binomial support, joint edge weights. The next level sees
 * the variance of the weighted mean, not variance of individual paths. */
export const kernel = [1, 4, 6, 4, 1] as const
export const factors = {
  depth: 100,
  normal: 32,
  albedo: 16,
  roughness: 25,
  luminance: 9,
}

export function spatial(f: RawFilm, input: Layers, stride: number): Layers {
  const { width, height, depth, instance, material, albedo, normal, roughness } = f
  const { direct: d, indirect: b, varianceDirect: dv, varianceIndirect: bv } = input
  const direct = d.slice(),
    indirect = b.slice(),
    varianceDirect = dv.slice(),
    varianceIndirect = bv.slice()
  for (let i = 0; i < depth.length; i++) {
    if (instance[i] < 0) continue
    const c = 3 * i,
      x = i % width,
      y = Math.floor(i / width)
    const dl = luminance(d, c),
      bl = luminance(b, c)
    let dr = 0,
      dg = 0,
      db = 0,
      dNoise = 0,
      dSum = 0
    let br = 0,
      bg = 0,
      bb = 0,
      bNoise = 0,
      bSum = 0
    for (let ky = 0; ky < 5; ky++) {
      const ny = y + (ky - 2) * stride
      if (ny < 0 || ny >= height) continue
      for (let kx = 0; kx < 5; kx++) {
        const nx = x + (kx - 2) * stride
        if (nx < 0 || nx >= width) continue
        const j = ny * width + nx,
          r = j * 3
        if (instance[i] !== instance[j] || material[i] !== material[j]) continue
        const dot = normal[c] * normal[r] + normal[c + 1] * normal[r + 1] + normal[c + 2] * normal[r + 2]
        const z = ((depth[i] - depth[j]) * factors.depth) / (stride * Math.max(depth[i], 0.1))
        const base =
          (albedo[c] - albedo[r]) ** 2 +
          (albedo[c + 1] - albedo[r + 1]) ** 2 +
          (albedo[c + 2] - albedo[r + 2]) ** 2
        const distance =
          z * z +
          factors.normal * Math.max(0, 1 - dot) +
          factors.albedo * base +
          factors.roughness * (roughness[i] - roughness[j]) ** 2
        const weight = kernel[kx] * kernel[ky] * Math.exp(-distance)
        const a =
          weight *
          Math.exp(-((luminance(d, r) - dl) ** 2) / (1e-12 + factors.luminance * (dv[i] + dv[j])))
        const t =
          weight *
          Math.exp(-((luminance(b, r) - bl) ** 2) / (1e-12 + factors.luminance * (bv[i] + bv[j])))
        dr += d[r] * a
        dg += d[r + 1] * a
        db += d[r + 2] * a
        dNoise += dv[j] * a * a
        dSum += a
        br += b[r] * t
        bg += b[r + 1] * t
        bb += b[r + 2] * t
        bNoise += bv[j] * t * t
        bSum += t
      }
    }
    if (dSum > 0) {
      direct[c] = dr / dSum
      direct[c + 1] = dg / dSum
      direct[c + 2] = db / dSum
      varianceDirect[i] = dNoise / (dSum * dSum)
    }
    if (bSum > 0) {
      indirect[c] = br / bSum
      indirect[c + 1] = bg / bSum
      indirect[c + 2] = bb / bSum
      varianceIndirect[i] = bNoise / (bSum * bSum)
    }
  }
  return { direct, indirect, varianceDirect, varianceIndirect }
}
