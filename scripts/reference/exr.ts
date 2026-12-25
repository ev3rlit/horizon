import { FloatType } from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import type { Image } from '../../packages/reference/src/film'
import { size } from './protocol'

export function readCycles(bytes: Buffer): Image {
  const { data, width, height } = new EXRLoader()
    .setDataType(FloatType)
    .parse(Uint8Array.from(bytes).buffer)
  if (
    width !== size.width ||
    height !== size.height ||
    !(data instanceof Float32Array) ||
    data.length !== width * height * 4
  )
    throw new Error('Unexpected EXR layout')
  // The loader returns bottom-up RGBA. Restore our top-left raster convention.
  const rgb = new Float64Array(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = ((height - 1 - y) * width + x) * 4
      for (let c = 0; c < 3; c++) {
        const v = data[i + c]
        if (!Number.isFinite(v)) throw new Error('Non-finite EXR pixel')
        rgb[3 * (y * width + x) + c] = v
      }
    }
  return { width, height, rgb }
}
