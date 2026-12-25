import type { Image } from '../../packages/reference/src/film'
import { regions, size } from './protocol'

type Rect = readonly [number, number, number, number]
export function luminance(r: number, g: number, b: number) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function region(image: Image, [x0, y0, w, h]: Rect) {
  if (x0 < 0 || y0 < 0 || w <= 0 || h <= 0 || x0 + w > image.width || y0 + h > image.height)
    throw new Error('Region outside image')
  let sum = 0,
    max = 0
  const { rgb, width } = image
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) {
      const k = (y * width + x) * 3
      const value = luminance(rgb[k], rgb[k + 1], rgb[k + 2])
      if (!Number.isFinite(value)) throw new Error('Non-finite patch')
      sum += value
      max = Math.max(max, value)
    }
  return { mean: sum / (w * h), max }
}

export function mean(samples: number[]) {
  return samples.reduce((a, b) => a + b, 0) / samples.length
}

// One independent observation per seed, not per pixel. Student t(7), two-sided 95%.
export function interval(samples: number[]) {
  if (samples.length !== 8 || !samples.every(Number.isFinite))
    throw new Error('Need eight finite seed means')
  const average = mean(samples)
  const variance = samples.reduce((sum, x) => sum + (x - average) ** 2, 0) / 7
  const half = 2.3646242516 * Math.sqrt(variance / 8)
  if (!(average > 0)) throw new Error('Expected a positive patch mean')
  return { samples, mean: average, half95: half, relativeHalf95: half / average }
}

export function comparePatch(everlight: number[], cycles: number[]) {
  const a = interval(everlight),
    b = interval(cycles)
  const relativeError = Math.abs(a.mean - b.mean) / b.mean
  return {
    everlight: a,
    cycles: b,
    relativeError,
    pass: relativeError <= 0.05 && a.relativeHalf95 <= 0.02 && b.relativeHalf95 <= 0.02,
  }
}

export function averageImage(images: Image[]): Image {
  if (!images.length) throw new Error('No input images')
  const { width, height } = images[0]
  const rgb = new Float64Array(3 * width * height)
  for (const im of images) {
    if (im.width !== width || im.height !== height || im.rgb.length !== rgb.length)
      throw new Error('Mismatched images')
    for (let i = 0; i < rgb.length; i++) rgb[i] += im.rgb[i] / images.length
  }
  return { width, height, rgb }
}
export function rmse(a: Image, b: Image) {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Mismatched images')
  let error = 0
  for (let k = 0; k < a.rgb.length; k++) error += (a.rgb[k] - b.rgb[k]) ** 2
  if (!Number.isFinite(error)) throw new Error('Non-finite image error')
  return Math.sqrt(error / a.rgb.length)
}

// Independent midpoint quadrature for the unobstructed floor patch. Reconstruct the
// pinhole from yaw and pitch rather than reusing camera rays, triangle hits or light PDFs.
export function integrateFloor(n: number) {
  const [x0, y0, w, h] = regions.floor
  const yaw = Math.atan2(-1.54, 5.7),
    pitch = Math.atan2(-0.44, Math.hypot(1.54, 5.7))
  const sy = Math.sin(yaw),
    cy = Math.cos(yaw),
    sp = Math.sin(pitch),
    cp = Math.cos(pitch)
  const step = (2 * Math.tan((47 * Math.PI) / 360)) / size.height
  let sum = 0
  for (let y = y0 + 0.25; y < y0 + h; y += 0.5)
    for (let x = x0 + 0.25; x < x0 + w; x += 0.5) {
      const u = (x - size.width / 2) * step,
        v = (size.height / 2 - y) * step
      const t = -1.48 / (sp + v * cp)
      const px = 1 + t * (sy * cp + u * cy - v * sy * sp)
      const pz = 4.2 + t * (-cy * cp + u * sy + v * cy * sp)
      // Every line to the lamp passes the shelf on its open side.
      if (px + ((-2 - px) * 0.82) / 2.26 <= -1.48 || px >= 1.74 || pz >= 5 || pz <= -6)
        throw new Error('Quadrature patch is no longer unobstructed')
      const projectedLight = 0.6 * (px + 2) + 0.8 * 2.26
      for (let j = 0; j < n; j++) {
        const f = (j + 0.5) / n,
          ly = 2.26 + 0.36 * f
        const xy2 = (px + 2 - 0.48 * f) ** 2 + ly ** 2
        for (let i = 0; i < n; i++) {
          const dz = pz - 0.65 + (1.6 * (i + 0.5)) / n
          const r2 = xy2 + dz * dz
          sum += (ly * projectedLight) / (r2 * r2)
        }
      }
    }
  return (sum * 0.8 * luminance(14, 10, 6.5) * 0.96) / (Math.PI * 4 * w * h * n * n)
}
