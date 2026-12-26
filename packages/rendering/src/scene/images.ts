import type { TextureData } from './types'

const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
const toByte = (linear: number) =>
  Math.round((linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055) * 255)

/** Resizes a texture and returns its whole mip chain, finest first. Colours are averaged as
 * light and not as sRGB codes, which would darken fine detail in the distance. */
export function textureMips(
  texture: TextureData,
  width: number,
  height: number,
): readonly Readonly<{ width: number; height: number; pixels: Uint8Array }>[] {
  const color = texture.encoding === 'color'
  const decode = (code: number, channel: number) => (color && channel < 3 ? toLinear[code] : code / 255)
  let level = {
    width: texture.width,
    height: texture.height,
    pixels: texture.pixels,
  }
  const encode = (data: Float32Array) => {
    const pixels = new Uint8Array(data.length)
    for (let i = 0; i < data.length; i++)
      pixels[i] = color && i % 4 < 3 ? toByte(data[i]) : Math.round(data[i] * 255)
    return pixels
  }
  const linear = new Float32Array(level.pixels.length)
  for (let i = 0; i < linear.length; i++) linear[i] = decode(level.pixels[i], i % 4)
  let source: { width: number; height: number; data: Float32Array } = { ...level, data: linear }
  if (texture.width !== width || texture.height !== height) {
    source = resize(source, width, height)
    level = { width, height, pixels: encode(source.data) }
  }
  const out = [level]
  while (source.width > 1 || source.height > 1) {
    source = resize(
      source,
      Math.max(1, Math.floor(source.width / 2)),
      Math.max(1, Math.floor(source.height / 2)),
    )
    out.push({ width: source.width, height: source.height, pixels: encode(source.data) })
  }
  return out
}

type Image = Readonly<{ width: number; height: number; data: Float32Array }>
function resize(image: Image, width: number, height: number): Image {
  return resizeRows(resizeColumns(image, width), height)
}
/** Weights of the source texels under one target texel: an area average when it shrinks and
 * linear interpolation when it grows. */
function taps(from: number, to: number): readonly (readonly [index: number, weight: number])[][] {
  const ratio = from / to
  return Array.from({ length: to }, (_, i) => {
    if (ratio <= 1) {
      const center = (i + 0.5) * ratio - 0.5
      const low = Math.floor(center)
      const t = center - low
      return [
        [Math.max(0, low), 1 - t],
        [Math.min(from - 1, low + 1), t],
      ]
    }
    const [begin, end] = [i * ratio, (i + 1) * ratio]
    const out: [number, number][] = []
    for (let k = Math.floor(begin); k < Math.min(from, Math.ceil(end - 1e-9)); k++)
      out.push([k, (Math.min(end, k + 1) - Math.max(begin, k)) / ratio])
    return out
  })
}
function resizeColumns({ width, height, data }: Image, to: number): Image {
  if (to === width) return { width, height, data }
  const list = taps(width, to)
  const out = new Float32Array(to * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < to; x++)
      for (const [k, weight] of list[x])
        for (let c = 0; c < 4; c++) out[(y * to + x) * 4 + c] += data[(y * width + k) * 4 + c] * weight
  return { width: to, height, data: out }
}
function resizeRows({ width, height, data }: Image, to: number): Image {
  if (to === height) return { width, height, data }
  const list = taps(height, to)
  const out = new Float32Array(width * to * 4)
  for (let y = 0; y < to; y++)
    for (const [k, weight] of list[y])
      for (let i = 0; i < width * 4; i++) out[y * width * 4 + i] += data[k * width * 4 + i] * weight
  return { width, height: to, data: out }
}
