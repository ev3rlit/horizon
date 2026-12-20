import { PNG } from 'pngjs'
import type { Vec } from './math'

export type Image = { width: number; height: number; rgb: Float64Array }
export type Contributions = { direct: Vec; indirect: Vec; emission: Vec }
export const layers = ['radiance', 'direct', 'indirect', 'emission'] as const
export type Layer = (typeof layers)[number]

export function dimensions(width: number, height: number) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 16_777_216
  )
    throw new RangeError('Expected positive integer dimensions up to 16 megapixels')
  return width * height
}

// Every tile has a single writer. All layers and sample counts can therefore
// live in one buffer, with no cross-thread reduction or extra frame copies.
const sumStride = layers.length * 3 * Float64Array.BYTES_PER_ELEMENT
const pixelBytes = sumStride + Uint32Array.BYTES_PER_ELEMENT
export function sharedFilm(width: number, height: number) {
  return new SharedArrayBuffer(dimensions(width, height) * pixelBytes)
}

export class Film {
  readonly counts: Uint32Array
  private readonly sums: Record<Layer, Float64Array>

  constructor(
    readonly width: number,
    readonly height: number,
    storage?: SharedArrayBuffer,
  ) {
    const size = dimensions(width, height)
    const bytes = storage ?? new ArrayBuffer(size * pixelBytes)
    if (bytes.byteLength !== size * pixelBytes) throw new RangeError('Film storage size mismatch')
    this.counts = new Uint32Array(bytes, size * sumStride, size)
    const buffer = (i: number) =>
      new Float64Array(bytes, i * size * 3 * Float64Array.BYTES_PER_ELEMENT, size * 3)
    this.sums = { radiance: buffer(0), direct: buffer(1), indirect: buffer(2), emission: buffer(3) }
  }
  add(pixel: number, { direct, indirect, emission }: Contributions) {
    if (!Number.isInteger(pixel) || pixel < 0 || pixel >= this.counts.length)
      throw new RangeError('Pixel outside film')
    const s = this.sums
    for (let i = 0; i < 3; i++) {
      const k = pixel * 3 + i
      const total = direct[i] + indirect[i] + emission[i]
      if (!Number.isFinite(total)) throw new Error('Non-finite radiance at pixel ' + pixel)
      s.radiance[k] += total
      s.direct[k] += direct[i]
      s.indirect[k] += indirect[i]
      s.emission[k] += emission[i]
    }
    this.counts[pixel]++
  }
  // Validate all four linear layers in place, before allocating export images.
  audit() {
    const { radiance, direct, indirect, emission } = this.sums
    let nonFinite = 0,
      maxPassError = 0,
      peak = 0
    for (let i = 0; i < this.counts.length; i++) {
      const n = this.counts[i]
      if (!n) throw new Error('Unsampled pixel ' + i)
      for (let k = i * 3; k < i * 3 + 3; k++) {
        const total = radiance[k] / n
        const combined = direct[k] / n + indirect[k] / n + emission[k] / n
        if (!Number.isFinite(total) || !Number.isFinite(combined)) nonFinite++
        maxPassError = Math.max(maxPassError, Math.abs(total - combined))
        peak = Math.max(peak, total)
      }
    }
    return { nonFinite, maxPassError, peak }
  }
  image(layer: Layer = 'radiance', rgb = new Float64Array(this.counts.length * 3)): Image {
    if (rgb.length !== this.counts.length * 3) throw new RangeError('RGB size mismatch')
    const sums = this.sums[layer]
    for (let pixel = 0; pixel < this.counts.length; pixel++) {
      const n = this.counts[pixel]
      if (!n) throw new Error('Unsampled pixel ' + pixel)
      for (let i = 0; i < 3; i++) rgb[pixel * 3 + i] = sums[pixel * 3 + i] / n
    }
    return { width: this.width, height: this.height, rgb }
  }
}

function checkImage({ width, height, rgb }: Image) {
  if (dimensions(width, height) * 3 !== rgb.length) throw new RangeError('RGB size mismatch')
}

// PFM RGB, bottom row first. Negative scale specifies little-endian float32.
export function encodePfm(image: Image) {
  checkImage(image)
  const { width, height, rgb } = image
  const header = Buffer.from('PF\n' + width + ' ' + height + '\n-1.0\n')
  const bytes = Buffer.allocUnsafe(header.length + rgb.length * 4)
  header.copy(bytes)
  let offset = header.length
  for (let y = height - 1; y >= 0; y--)
    for (let x = 0; x < 3 * width; x++) {
      const value = rgb[y * 3 * width + x]
      if (!Number.isFinite(Math.fround(value))) throw new RangeError('Non-finite PFM sample')
      offset = bytes.writeFloatLE(value, offset)
    }
  return bytes
}

export function decodePfm(bytes: Buffer): Image {
  const header = /^PF\n(\d+) (\d+)\n-1\.0\n/.exec(bytes.toString('ascii', 0, 64))
  if (!header) throw new Error('Expected a little-endian RGB PFM with unit scale')
  const width = Number(header[1]),
    height = Number(header[2])
  let offset = header[0].length
  const size = dimensions(width, height) * 3
  if (bytes.length !== offset + 4 * size) throw new Error('Invalid PFM length')
  const rgb = new Float64Array(size)
  for (let y = height - 1; y >= 0; y--)
    for (let x = 0; x < 3 * width; x++) {
      const value = bytes.readFloatLE(offset)
      if (!Number.isFinite(value)) throw new RangeError('Non-finite PFM sample')
      rgb[y * 3 * width + x] = value
      offset += 4
    }
  return { width, height, rgb }
}

export function preview(image: Image, exposure = 0) {
  checkImage(image)
  const { width, height, rgb } = image
  const png = new PNG({ width, height })
  const gain = 2 ** exposure
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) {
      const v = rgb[i * 3 + c] * gain
      if (!Number.isFinite(v)) throw new RangeError('Non-finite display sample')
      const srgb = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
      png.data[4 * i + c] = Math.round(255 * Math.min(1, Math.max(0, srgb)))
    }
    png.data[4 * i + 3] = 255
  }
  return PNG.sync.write(png)
}
