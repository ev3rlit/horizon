import type { Pixels } from '@everlight/rendering/device'

export type Ground = (x: number, z: number) => number
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))

// One transfer, after the survey. Keep just the height channel. The mapping and
// bilinear interpolation match land() including the half-texel offset at the shore.
export function fromRelief({ width, height, channels, data }: Pixels): Ground {
  if (width < 2 || height < 2 || channels < 1 || data.length !== width * height * channels)
    throw new RangeError('Invalid terrain survey')
  const heights = new Float32Array(width * height)
  for (let i = 0; i < heights.length; i++) heights[i] = data[i * channels]
  function map(m: number, size: number) {
    return clamp((0.5 + (Math.sign(m) * Math.log1p(Math.abs(m) / 28)) / 11.2) * size - 0.5, 0, size - 1)
  }
  return (x, z) => {
    const u = map(x, width),
      v = map(z, height)
    const i = Math.min(width - 2, Math.floor(u)),
      j = Math.min(height - 2, Math.floor(v))
    const tx = u - i,
      ty = v - j
    const k = i + j * width
    const a = heights[k] * (1 - tx) + heights[k + 1] * tx
    const b = heights[k + width] * (1 - tx) + heights[k + width + 1] * tx
    return a * (1 - ty) + b * ty
  }
}

// The two stone ribs in gate.wgsl. Inflate their base profiles by the body
// radius and weathering, retaining the open channel and the gap between them.
export function stoneAt(x: number, y: number, z: number, radius: number) {
  if (Math.abs(z + 190) > 28 || Math.abs(x - 62) > 60) return false
  const along = 0.96 * (z + 190) - 0.28 * (x - 62)
  const localDepth = 0.12 * (y - 16) + 0.9928 * along
  const radial = Math.hypot(0.96 * (x - 62) + 0.28 * (z + 190), 0.9928 * (y - 16) - 0.12 * along)
  const pad = radius + 0.36
  return (
    (Math.abs(radial - 50.5) < 3.55 + pad && Math.abs(localDepth) < 3.1 + pad) ||
    (Math.abs(radial - 43.3) < 1.36 + pad && Math.abs(localDepth + 3.8) < 1.6 + pad)
  )
}
