import { readFileSync } from 'node:fs'
import type { Image } from '../../packages/reference/src/film'

export function viewer(
  report: object,
  images: Record<'direct' | 'indirect' | 'path' | 'cycles', Image>,
) {
  const encoded = Object.fromEntries(
    Object.entries(images).map(([name, image]) => {
      const pixels = Buffer.allocUnsafe(image.rgb.length * 4)
      image.rgb.forEach((value, i) => pixels.writeFloatLE(value, 4 * i))
      return [name, pixels.toString('base64')]
    }),
  )
  const data = JSON.stringify({ ...report, images: encoded }).replaceAll('<', '\\u003c')
  return readFileSync('scripts/reference/viewer.html', 'utf8').replace('__PAYLOAD__', () => data)
}
