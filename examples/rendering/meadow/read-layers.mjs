// Pixel ownership is measured on an unjittered, paused frame. No averaged
// colours, HUD, JPEG compression or inferred instance area enter the counts.
import { strict as assert } from 'node:assert'
import { PNG } from 'pngjs'
import { layers } from './surfaces.ts'
export { layers }

export const tags = Object.keys(layers)
const colors = new Map(Object.entries(layers).map(([tag, rgb]) => [rgb, tag]))
const zero = () => Object.fromEntries(tags.map((tag) => [tag, 0]))
export const sum = (row) => Object.values(row).reduce((a, n) => a + n, 0)
export function inspect(bytes, size) {
  const { width, height, data } = PNG.sync.read(bytes)
  assert.deepEqual([width, height], size)
  const pixels = zero()
  const lower = zero()
  const border = width * height * 2
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
    const tag = colors.get(key)
    if (!tag) throw Error('Unlabelled pixel ' + key.toString(16) + ' at ' + i / 4)
    pixels[tag]++
    if (i >= border) lower[tag]++
  }
  assert.equal(sum(pixels), width * height)
  assert.equal(sum(lower), (width * height) / 2)
  return { pixels, lower }
}
