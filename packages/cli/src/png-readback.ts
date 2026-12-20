import { EngineFault, issue } from './core.js'

const signature = [137, 80, 78, 71, 13, 10, 26, 10]
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})
function invalid(offset: number): never {
  throw new EngineFault(issue('capture.png', { phase: 'effect', context: { offset } }))
}

/** Bound and detach the device buffer before release. Check the PNG
 * signature, chunk bounds, checksums and dimensions without decoding pixels. */
export function pngReadback(raw: Uint8Array<ArrayBuffer>) {
  if (
    !(raw instanceof Uint8Array) ||
    raw.byteLength > 16 * 1024 * 1024 ||
    signature.some((byte, i) => raw[i] !== byte)
  )
    invalid(0)
  const data = Uint8Array.from(raw)
  const view = new DataView(data.buffer)
  let offset = signature.length,
    width = 0,
    height = 0,
    payload = 0
  while (offset + 12 <= data.length) {
    const length = view.getUint32(offset)
    const end = offset + 8 + length
    if (end + 4 > data.length) invalid(offset)
    const name = String.fromCharCode(...data.subarray(offset + 4, offset + 8))
    let crc = 0xffffffff
    for (let i = offset + 4; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ data[i]) & 255]
    if (~crc >>> 0 !== view.getUint32(end)) invalid(offset)
    if (offset === signature.length) {
      if (name !== 'IHDR' || length !== 13) invalid(offset)
      width = view.getUint32(offset + 8)
      height = view.getUint32(offset + 12)
      if (!width || !height || width > 8192 || height > 8192) invalid(offset)
    } else if (name === 'IHDR') invalid(offset)
    else if (name === 'IDAT') payload += length
    else if (name === 'IEND') {
      if (length !== 0 || !payload || end + 4 !== data.length) invalid(offset)
      return { data, width, height }
    }
    offset = end + 4
  }
  return invalid(offset)
}
