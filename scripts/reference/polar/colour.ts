// The R4 display palettes are authored in the reference monitor's RGB space.
// D50 matrix from inverse(sRGB colorants) × source colorants, with
// the monitor's shared type-0 transfer curve. No image pixels are inputs.
import type { PNG } from 'pngjs'

export const monitor = {
  name: 'LG HDR WQHD',
  profile: '763e57cbdb04cd4d7f6906136ee21b768f9786881aff75ae44b2f1dcd1edd91f',
  gamma: 1.96099853515625,
  toLinearSRGB: [
    [1.01106929788, -0.01335525729, 0.00208732439],
    [-0.00467181869, 1.00630258219, -0.00150373349],
    [-0.0087902111, -0.05145231807, 1.0599727155],
  ],
}
const linear = Float64Array.from({ length: 256 }, (_, i) => (i / 255) ** monitor.gamma)
function code(v: number) {
  const n = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
  return Math.min(255, Math.max(0, Math.round(n * 255)))
}

// Call only on display palettes and the matching screenshot. Depth, Cycles,
// the linear path passes and their sRGB previews already have other encodings.
export function toSRGB(image: PNG) {
  const pixels = image.data
  for (let i = 0; i < pixels.length; i += 4) {
    const r = linear[pixels[i]],
      g = linear[pixels[i + 1]],
      b = linear[pixels[i + 2]]
    for (let j = 0; j < 3; j++) {
      const m = monitor.toLinearSRGB[j]
      pixels[i + j] = code(m[0] * r + m[1] * g + m[2] * b)
    }
  }
  return image
}
