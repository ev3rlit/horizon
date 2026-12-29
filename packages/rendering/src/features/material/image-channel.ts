import { z } from 'zod'
import { fail } from '../../ir/fault'
import { within, whole } from './node'
import type { RasterEdge } from './runtime-raster'

export const maskRatio = z.number().min(0).max(1)
export const maskDimension = z.int().min(2).max(2048)
export const maskValues = z.array(maskRatio).max(2048 * 2048)
export const maskPoint = z.tuple([maskRatio, maskRatio])

export function materialPixelCount(width: number, height: number) {
  return whole(width, 'width', 2, 8192) * whole(height, 'height', 2, 8192)
}
export function checkedChannel(count: number, values: ArrayLike<number>, max = 1) {
  if (values.length !== count)
    fail(
      'material.image',
      ['values'],
      'Channel length must match dimensions',
      { count, length: values.length },
      'validation',
    )
  for (let i = 0; i < count; i++) within(values[i], 'sample', 0, max)
  return values
}

export const saturateMask = (value: number) => Math.min(1, Math.max(0, value))
export function materialTap(width: number, height: number, values: ArrayLike<number>, edge: RasterEdge) {
  const index =
    edge === 'repeat'
      ? (i: number, size: number) => ((i % size) + size) % size
      : (i: number, size: number) => Math.min(size - 1, Math.max(0, i))
  return (x: number, y: number) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      dx = x - i,
      dy = y - j
    const left = index(i, width),
      right = index(i + 1, width),
      top = index(j, height) * width,
      bottom = index(j + 1, height) * width
    return (
      (1 - dy) * ((1 - dx) * values[top + left] + dx * values[top + right]) +
      dy * ((1 - dx) * values[bottom + left] + dx * values[bottom + right])
    )
  }
}

/** Prepare a reusable bilinear lookup. Coordinates start at the top left and address texel centres at (i+.5)/size. */
export function materialChannelSampler(
  width: number,
  height: number,
  values: ArrayLike<number>,
  edge: RasterEdge = 'clamp',
) {
  const tap = materialTap(width, height, checkedChannel(materialPixelCount(width, height), values), edge)
  return (u: number, v: number) => tap(u * width - 0.5, v * height - 0.5)
}

/** Decode raw RGBA, with transfer only on colour, never on alpha or on linear data. */
export function importMaterialChannel(
  width: number,
  height: number,
  rgba: ArrayLike<number>,
  channel: 'red' | 'green' | 'blue' | 'alpha' | 'luma',
  encoding: 'srgb8' | 'linear8' | 'float' = 'srgb8',
) {
  const n = materialPixelCount(width, height)
  const max = encoding === 'float' ? 1 : 255
  checkedChannel(n * 4, rgba, max)
  const read = (index: number) => {
    const value = rgba[index] / max
    return encoding === 'srgb8'
      ? value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4
      : value
  }
  const offset = { red: 0, green: 1, blue: 2, alpha: 3, luma: 0 }[channel]
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const j = i * 4
    out[i] =
      channel === 'luma'
        ? 0.2126 * read(j) + 0.7152 * read(j + 1) + 0.0722 * read(j + 2)
        : channel === 'alpha'
          ? rgba[j + 3] / max
          : read(j + offset)
  }
  return out
}

/** Reorder or replicate scalar channels. A number fills that component with a constant. */
export function packMaterialChannels(
  width: number,
  height: number,
  channels: readonly [
    ArrayLike<number> | number,
    ArrayLike<number> | number,
    ArrayLike<number> | number,
    ArrayLike<number> | number,
  ],
) {
  const n = materialPixelCount(width, height)
  const out = new Uint8Array(n * 4)
  channels.forEach((channel, c) => {
    if (typeof channel === 'number') within(channel, 'constant', 0, 1)
    else checkedChannel(n, channel)
    for (let i = 0; i < n; i++)
      out[i * 4 + c] = Math.round(255 * (typeof channel === 'number' ? channel : channel[i]))
  })
  return out
}

/** Adjust linear RGB triples in HSV. Hue is a relative rotation in turns. Alpha is preserved. */
export function adjustMaterialHSV(
  width: number,
  height: number,
  rgba: ArrayLike<number>,
  options: Readonly<{ hue?: number; saturation?: number; value?: number }>,
) {
  const count = materialPixelCount(width, height)
  const { hue = 0, saturation = 1, value = 1 } = options
  within(hue, 'hue', -360, 360)
  within(saturation, 'saturation', 0, 100)
  within(value, 'value', 0, 100)
  const out = Float32Array.from(checkedChannel(count * 4, rgba))
  for (let j = 0; j < out.length; j += 4) {
    const r = out[j],
      g = out[j + 1],
      b = out[j + 2]
    const max = Math.max(r, g, b),
      delta = max - Math.min(r, g, b)
    const h =
      delta === 0
        ? 0
        : max === r
          ? (g - b) / delta
          : max === g
            ? 2 + (b - r) / delta
            : 4 + (r - g) / delta
    const s = max === 0 ? 0 : saturateMask((delta / max) * saturation)
    const v = saturateMask(max * value)
    for (let c = 0; c < 3; c++) {
      const k = (((h + hue * 6 - 2 * c) % 6) + 6) % 6
      out[j + c] = v * (1 - s * saturateMask(2 - Math.abs(k - 3)))
    }
  }
  return out
}
