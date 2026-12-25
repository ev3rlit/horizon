import { clamp } from '../../../packages/engine/src/time'
type RGB = [number, number, number]

function decode(byte: number) {
  const v = byte / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
function encode(linear: number) {
  const v = clamp(linear)
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))
    .toString(16)
    .padStart(2, '0')
}
export function linearRGB(color: string): RGB {
  if (!/^#[a-f0-9]{6}$/i.test(color)) throw new RangeError('6자리 sRGB 색이 필요합니다.')
  const packed = Number.parseInt(color.slice(1), 16)
  return [decode(packed >> 16), decode((packed >> 8) & 255), decode(packed & 255)]
}
export const hex = (value: RGB) => '#' + value.map(encode).join('')
export const luminance = ([r, g, b]: RGB) => 0.2126 * r + 0.7152 * g + 0.0722 * b

// A JPEG is opaque. Decode before averaging to avoid the bias toward
// dark tones introduced when averaging gamma-encoded channel values.
export function samplePatch(pixels: Uint8ClampedArray): RGB {
  if (!pixels.length || pixels.length % 4 !== 0) throw new RangeError('RGBA 표본이 필요합니다.')
  let r = 0,
    g = 0,
    b = 0
  for (let i = 0; i < pixels.length; i += 4) {
    r += decode(pixels[i])
    g += decode(pixels[i + 1])
    b += decode(pixels[i + 2])
  }
  const n = pixels.length / 4
  return [r / n, g / n, b / n]
}

// Match the sample's chromaticity at the existing material luminance.
// If a component is outside [0,1], move toward a neutral of the same Y.
// A black patch contains no hue evidence, so don't assign it a tint.
export function transferPigment(original: string, sample: RGB, amount: number, preserve: boolean) {
  const base = linearRGB(original)
  const y = luminance(base),
    photo = luminance(sample)
  const out: RGB = [0, 0, 0]
  if (preserve && photo === 0) return original
  const scale = preserve ? y / photo : 1
  const peak = Math.max(...sample) * scale
  const chroma = preserve && peak > 1 ? (1 - y) / (peak - y) : 1
  for (let k = 0; k < 3; k++) {
    const v = sample[k] * scale
    const target = preserve ? y + chroma * (v - y) : v
    out[k] = base[k] + (target - base[k]) * clamp(amount)
  }
  return hex(out)
}

// Convert a pointer in a CSS object-fit: contain box back to the original
// image grid. Reject the letterbox instead of sampling an unrelated edge.
export function imagePoint(
  width: number,
  height: number,
  box: { width: number; height: number },
  x: number,
  y: number,
) {
  if (width < 1 || height < 1 || box.width <= 0 || box.height <= 0) return
  const scale = Math.min(box.width / width, box.height / height)
  const i = Math.floor((x - box.width / 2) / scale + width / 2)
  const j = Math.floor((y - box.height / 2) / scale + height / 2)
  if (i >= 0 && i < width && j >= 0 && j < height) return { x: i, y: j }
}
