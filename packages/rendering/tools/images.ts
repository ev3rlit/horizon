/** Comparing and saving pictures, for tools and tests. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { PNG } from 'pngjs'

export type Picture = Readonly<{
  width: number
  height: number
  channels: number
  data: Float32Array | Uint32Array
}>
/** Unpacks floats that a page sent as base64. */
export function unpack(
  shot: Readonly<{ width: number; height: number; channels: number; base64: string }>,
): Picture {
  const { width, height, channels } = shot
  const bytes = new Uint8Array(Buffer.from(shot.base64, 'base64'))
  return { width, height, channels, data: new Float32Array(bytes.buffer) }
}

/** Saves a picture as a PNG and returns the absolute path. Values from 0 to 1 become 8 bits, after
 * `show` when it is given. */
export function savePicture(
  file: string,
  picture: Picture,
  show: (texel: readonly number[]) => readonly number[] = (texel) => texel,
): string {
  const { width, height, channels, data } = picture
  const png = new PNG({ width, height })
  const source: number[] = new Array(channels)
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < channels; c++) source[c] = data[i * channels + c]
    const texel = show(source)
    for (let c = 0; c < 3; c++)
      png.data[i * 4 + c] = Math.round(Math.min(1, Math.max(0, texel[c] ?? texel[0])) * 255)
    png.data[i * 4 + 3] = 255
  }
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, PNG.sync.write(png))
  return path
}

export type Difference = Readonly<{ mean: number; p99: number; max: number; count: number }>
/** Measures how far two pictures are apart, by default in steps of 8 bits. Only the first
 * `channels` of each texel count, and only texels that `where` accepts. */
export function difference(
  a: Picture,
  b: Picture,
  options: Readonly<{ channels?: number; unit?: number; where?: (texel: number) => boolean }> = {},
): Difference {
  const { channels = Math.min(3, a.channels, b.channels), unit = 1 / 255, where = () => true } = options
  if (a.width !== b.width || a.height !== b.height)
    throw new Error(`Sizes differ: ${a.width} x ${a.height} and ${b.width} x ${b.height}`)
  const found: number[] = []
  for (let i = 0; i < a.width * a.height; i++) {
    if (!where(i)) continue
    for (let c = 0; c < channels; c++) {
      const gap = Math.abs(a.data[i * a.channels + c] - b.data[i * b.channels + c])
      // A picture full of NaN must not count as equal.
      if (Number.isNaN(gap)) throw new Error(`Texel ${i} is not a number`)
      found.push(gap / unit)
    }
  }
  found.sort((x, y) => x - y)
  return {
    mean: found.reduce((sum, value) => sum + value, 0) / found.length,
    p99: found[Math.floor(found.length * 0.99)],
    max: found.at(-1)!,
    count: found.length,
  }
}
