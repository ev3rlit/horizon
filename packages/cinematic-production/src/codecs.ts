import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { endianness } from 'node:os'
import type { OutputFrame, OutputJob } from './render.js'

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
function chunk(tag: string, body: Buffer) {
  const c = Buffer.allocUnsafe(body.length + 12)
  c.writeUInt32BE(body.length)
  c.write(tag, 4, 4, 'ascii')
  body.copy(c, 8)
  c.writeUInt32BE(crc32(c.subarray(4, -4)), body.length + 8)
  return c
}

/** Encode an opaque, non-interlaced sRGB frame without lossy conversion. */
export function png(rgb: Uint8Array, width: number, height: number) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const stride = width * 3,
    raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++)
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('sRGB', Buffer.of(0)),
    chunk('IDAT', deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Read the emitted PNG subset, checking its exact header, CRCs and decompressed layout. */
export function validPng(input: Buffer, width: number, height: number) {
  let offset = 8
  if (!input.subarray(0, offset).equals(signature)) return false
  for (const tag of ['IHDR', 'sRGB', 'IDAT', 'IEND']) {
    const n = input.readUInt32BE(offset),
      end = offset + n + 8
    if (
      input.toString('ascii', offset + 4, offset + 8) !== tag ||
      crc32(input.subarray(offset + 4, end)) !== input.readUInt32BE(end)
    )
      return false
    const body = input.subarray(offset + 8, end)
    if (
      tag === 'IHDR' &&
      (body.readUInt32BE() !== width ||
        body.readUInt32BE(4) !== height ||
        !body.subarray(8).equals(Buffer.of(8, 2, 0, 0, 0)))
    )
      return false
    if (tag === 'sRGB' && !body.equals(Buffer.of(0))) return false
    if (tag === 'IDAT') {
      const row = 1 + 3 * width
      const bytes = inflateSync(body, { maxOutputLength: height * row })
      if (bytes.length !== row * height) return false
      for (let i = 0; i < height; i++) if (bytes[i * row] !== 0) return false
    }
    if (tag === 'IEND' && n !== 0) return false
    offset = end + 4
  }
  return offset === input.length
}

/** Serialize typed output as little-endian values, regardless of the producing device. */
export function littleEndian(data: Int16Array | Uint32Array | Float32Array) {
  const view = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (endianness() === 'LE') return view
  return data.BYTES_PER_ELEMENT === 2 ? Buffer.from(view).swap16() : Buffer.from(view).swap32()
}

function auxHeader(job: OutputJob) {
  const { width, height } = job
  return Buffer.from(
    JSON.stringify({
      width,
      height,
      endian: 'little',
      channels: [
        { name: 'linear', type: 'RGB32F', stride: width * 12 },
        { name: 'depthM', type: 'F32', stride: width * 4 },
        { name: 'id', type: 'U32', stride: width * 4 },
      ],
    }) + '\n',
  )
}

/** Store the three planar fields independently of the sRGB image. */
export function auxData(job: OutputJob, data: Required<OutputFrame>) {
  return Buffer.concat([
    auxHeader(job),
    littleEndian(data.linear),
    littleEndian(data.depth),
    littleEndian(data.ids),
  ])
}
export function validAux(job: OutputJob, bytes: Buffer) {
  const header = auxHeader(job)
  return (
    bytes.length === header.length + job.width * job.height * 20 &&
    bytes.subarray(0, header.length).equals(header)
  )
}

/** PCM16 stereo at 48kHz, with a header computed from the exact number of interleaved bytes. */
export function waveHeader(byteLength: number) {
  const b = Buffer.alloc(44)
  b.write('RIFF')
  b.writeUInt32LE(36 + byteLength, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(2, 22)
  b.writeUInt32LE(48000, 24)
  b.writeUInt32LE(192000, 28)
  b.writeUInt16LE(4, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(byteLength, 40)
  return b
}
