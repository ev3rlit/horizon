import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { captures } from '../../../docs/features/procedural-material/catalog/improvement/light.mjs'
import { hash } from './surface.mjs'
const encode = (x) =>
  Math.round(
    255 * Math.max(0, Math.min(1, x < 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055)),
  )
// A single board per exposure. Each row shows diffuse, grazing and studio sphere at fixed exposure.
export function board(ref, candidate) {
  const side = ref.width
  const image = new PNG({ width: side * 6, height: side * 4 })
  for (const [row, s] of [ref, candidate].entries()) {
    assert.equal(s.height, side)
    assert.equal(s.width, side)
    const plane = captures(s)
    const sphere = captures(s, 'sphere')
    for (const [col, pixels] of [plane.diffuse, plane.directional, sphere.hdri].entries())
      for (let y = 0; y < side * 2; y++)
        for (let x = 0; x < side * 2; x++) {
          const src = (y >> 1) * side + (x >> 1)
          const dst = ((row * side * 2 + y) * image.width + col * side * 2 + x) * 4
          for (let i = 0; i < 3; i++)
            image.data[dst + i] = col === 2 && !sphere.mask[src] ? 50 : encode(pixels[src * 3 + i])
          image.data[dst + 3] = 255
        }
  }
  const data = PNG.sync.write(image)
  return { data, sha256: hash(data) }
}
