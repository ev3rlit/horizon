import { textureMips } from '../../scene/images'
import { fault } from '../../ir/fault'

export type MaterialMap = Readonly<{
  width: number
  height: number
  /** Linear floats in row-major RGBA order. Only RGB is transfer encoded. */
  rgba: ArrayLike<number>
  format: 'png' | 'exr' | 'ktx2'
  encoding: 'srgb' | 'linear' | 'data'
}>
const encoder = new TextEncoder()
function concat(...blocks: Uint8Array[]) {
  const data = new Uint8Array(blocks.reduce((n, a) => n + a.length, 0))
  let offset = 0
  for (const block of blocks) {
    data.set(block, offset)
    offset += block.length
  }
  return data
}
function word(n: number, little = false) {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, n, little)
  return b
}
const checksum = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n >>> 0
})
function chunk(type: string, payload: Uint8Array) {
  const name = encoder.encode(type)
  let crc = 0xffffffff
  for (const block of [name, payload])
    for (const byte of block) crc = checksum[(crc ^ byte) & 255] ^ (crc >>> 8)
  return concat(word(payload.length), name, payload, word(~crc))
}
// RFC 1950 with stored DEFLATE blocks. The same bytes work in browser and offline hosts.
function stored(bytes: Uint8Array) {
  const data = new Uint8Array(6 + bytes.length + 5 * Math.ceil(bytes.length / 65535))
  data.set([0x78, 1])
  let a = 1,
    b = 0,
    offset = 2
  for (let i = 0; i < bytes.length; i += 65535) {
    const n = Math.min(65535, bytes.length - i)
    data.set([i + n === bytes.length ? 1 : 0, n, n >>> 8, ~n, ~n >>> 8], offset)
    data.set(bytes.subarray(i, i + n), offset + 5)
    offset += n + 5
    for (let j = i; j < i + n; j++) {
      a = (a + bytes[j]) % 65521
      b = (b + a) % 65521
    }
  }
  data.set(word((b << 16) | a), offset)
  return data
}
export function encodeMaterialPng({
  width,
  height,
  pixels,
  encoding,
}: {
  width: number
  height: number
  pixels: Uint8Array
  encoding: 'color' | 'data'
}) {
  dimensions(width, height, pixels)
  const stride = 4 * width
  const lines = new Uint8Array(height * (stride + 1))
  for (let i = 0; i < height; i++)
    lines.set(pixels.subarray(i * stride, (i + 1) * stride), i * (stride + 1) + 1)
  return concat(
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', concat(word(width), word(height), Uint8Array.of(8, 6, 0, 0, 0))),
    ...(encoding === 'color' ? [chunk('sRGB', Uint8Array.of(0))] : []),
    chunk('IDAT', stored(lines)),
    chunk('IEND', new Uint8Array()),
  )
}
function exr({ width, height, rgba }: MaterialMap) {
  const integer = (n: number) => word(n, true)
  const text = (s: string) => encoder.encode(s + '\0')
  const attr = (name: string, type: string, data: Uint8Array) =>
    concat(text(name), text(type), integer(data.length), data)
  const window = concat(integer(0), integer(0), integer(width - 1), integer(height - 1))
  const channels = ['A', 'B', 'G', 'R']
  const header = concat(
    integer(20000630),
    integer(2),
    attr(
      'channels',
      'chlist',
      concat(
        ...channels.map((name) => concat(text(name), integer(2), integer(0), integer(1), integer(1))),
        Uint8Array.of(0),
      ),
    ),
    attr('compression', 'compression', Uint8Array.of(0)),
    attr('dataWindow', 'box2i', window),
    attr('displayWindow', 'box2i', window),
    attr('lineOrder', 'lineOrder', Uint8Array.of(0)),
    attr('pixelAspectRatio', 'float', integer(0x3f800000)),
    attr('screenWindowCenter', 'v2f', new Uint8Array(8)),
    attr('screenWindowWidth', 'float', integer(0x3f800000)),
    Uint8Array.of(0),
  )
  const stride = width * 16
  const out = new Uint8Array(header.length + height * (16 + stride))
  const view = new DataView(out.buffer)
  out.set(header)
  let offset = header.length + 8 * height
  for (let y = 0; y < height; y++) {
    view.setBigUint64(header.length + 8 * y, BigInt(offset), true)
    view.setUint32(offset, y, true)
    view.setUint32(offset + 4, stride, true)
    offset += 8
    for (const c of [3, 2, 1, 0])
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x) + c
        if (!Number.isFinite(Math.fround(rgba[i])))
          throw fault('materialValue', ['rgba', i], 'Expected a finite float32.')
        view.setFloat32(offset, rgba[i], true)
        offset += 4
      }
  }
  return out
}
// KTX 2.0. Filter colour maps as light with the scene's mip generator. A generic
// data map cannot tell us whether to filter normals, variances, masks or heights.
function ktx2({ width, height, encoding }: MaterialMap, pixels: Uint8Array) {
  const color = encoding === 'srgb'
  const levels =
    encoding === 'data'
      ? [{ pixels }]
      : textureMips(
          { id: 'material', width, height, pixels, encoding: color ? 'color' : 'data' },
          width,
          height,
        )
  const descriptor = 80 + 24 * levels.length
  const start = descriptor + 92
  const out = new Uint8Array(start + levels.reduce((n, level) => n + level.pixels.length, 0))
  const view = new DataView(out.buffer)
  out.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 13, 10, 26, 10])
  ;[color ? 43 : 37, 1, width, height, 0, 0, 1, levels.length, 0, descriptor, 92].forEach((v, i) =>
    view.setUint32(12 + 4 * i, v, true),
  )
  let offset = start
  // Level index is largest-first, but the stream carries the smallest mip first.
  for (let i = levels.length - 1; i >= 0; i--) {
    const data = levels[i].pixels
    ;[offset, data.length, data.length].forEach((n, k) =>
      view.setBigUint64(80 + 24 * i + 8 * k, BigInt(n), true),
    )
    out.set(data, offset)
    offset += data.length
  }
  view.setUint32(descriptor, 92, true)
  out.set([2, 0, 88, 0, 1, encoding === 'data' ? 0 : 1, color ? 2 : 1, 0, 0, 0, 0, 0, 4], descriptor + 8)
  for (let i = 0; i < 4; i++) {
    out.set([8 * i, 0, 7, i === 3 ? (color ? 31 : 15) : i], descriptor + 28 + 16 * i)
    view.setUint32(descriptor + 40 + 16 * i, 255, true)
  }
  return out
}
function dimensions(w: number, h: number, data: ArrayLike<number>) {
  if (
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    w <= 0 ||
    h <= 0 ||
    w * h > 4096 ** 2 ||
    data.length !== 4 * w * h
  )
    throw fault(
      'materialExportUnsupported',
      ['width', 'height'],
      'Expected a complete RGBA image within the export limit.',
    )
}
/** Export linear floats, preserving signed values in EXR and rejecting implicit clipping in LDR formats. */
export function exportMaterialMap(map: MaterialMap): Uint8Array {
  const { width, height, rgba, encoding, format } = map
  dimensions(width, height, rgba)
  if (
    !['srgb', 'linear', 'data'].includes(encoding) ||
    !['png', 'exr', 'ktx2'].includes(format) ||
    (format === 'exr' && encoding === 'srgb')
  )
    throw fault('materialExportUnsupported', ['format'], 'Unsupported transfer function or format.', {
      format,
      encoding,
    })
  if (format === 'exr') return exr(map)
  const pixels = Uint8Array.from(rgba, (v, i) => {
    if (!Number.isFinite(v) || v < 0 || v > 1)
      throw fault('materialValue', ['rgba', i], 'RGBA8 cannot represent this value.', { v })
    const y =
      i % 4 !== 3 && encoding === 'srgb'
        ? v <= 0.0031308
          ? 12.92 * v
          : 1.055 * v ** (1 / 2.4) - 0.055
        : v
    return Math.round(y * 255)
  })
  return format === 'ktx2'
    ? ktx2(map, pixels)
    : encodeMaterialPng({ width, height, pixels, encoding: encoding === 'srgb' ? 'color' : 'data' })
}
