import type { Format } from '../../ir/types'
import type { Pixels } from '../types'
import { formatInfo } from './formats'

let halves: Float32Array | undefined
/** Decodes one 16-bit float. */
export function fromHalf(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1
  const exponent = (bits >> 10) & 31
  const fraction = bits & 1023
  if (exponent === 31) return fraction ? NaN : sign * Infinity
  return exponent ? sign * 2 ** (exponent - 25) * (1024 + fraction) : sign * 2 ** -24 * fraction
}
// `Float16Array` is still missing from browsers this package can run on. A table of all
// 65,536 values is as fast and needs no fallback.
const halfTable = () => (halves ??= Float32Array.from({ length: 65536 }, (_, bits) => fromHalf(bits)))

const linear = Float32Array.from({ length: 256 }, (_, byte) => {
  const value = byte / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
})

/** Turns raw texels into numbers as a shader would read them: sRGB becomes linear, missing
 * colour channels are 0 and a missing alpha is 1. Depth keeps a single channel. */
export function decodePixels(
  format: Format,
  bytes: Uint8Array,
  width: number,
  height: number,
  /** Rows may be padded. */
  bytesPerRow: number = width * formatInfo[format].bytes,
): Pixels {
  const { channels: stored, kind, encoding, bytes: texel } = formatInfo[format]
  const channels = kind === 'depth' ? 1 : 4
  const count = width * height * channels
  const data = kind === 'uint' ? new Uint32Array(count) : new Float32Array(count)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const half = encoding === 'half' ? halfTable() : undefined
  const read = (at: number, channel: number): number => {
    switch (encoding) {
      case 'unorm8':
        return bytes[at + channel] / 255
      case 'srgb8':
        return channel === 3 ? bytes[at + 3] / 255 : linear[bytes[at + channel]]
      case 'uint8':
        return bytes[at + channel]
      case 'half':
        return half![view.getUint16(at + channel * 2, true)]
      case 'float':
        return view.getFloat32(at + channel * 4, true)
      case 'uint32':
        return view.getUint32(at + channel * 4, true)
      case 'unorm16':
        return view.getUint16(at, true) / 65535
      case 'unorm10a2': {
        const word = view.getUint32(at, true)
        return channel === 3 ? (word >>> 30) / 3 : ((word >>> (channel * 10)) & 1023) / 1023
      }
    }
  }
  let to = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * bytesPerRow + x * texel
      for (let channel = 0; channel < channels; channel++)
        data[to++] = channel < stored ? read(at, channel) : channel === 3 ? 1 : 0
    }
  return { width, height, channels, data }
}

/** Wraps the content of a buffer: one row of raw 32-bit words. */
export function wordPixels(bytes: Uint8Array): Pixels {
  const data = new Uint32Array(bytes.slice().buffer)
  return { width: data.length, height: 1, channels: 1, data }
}
