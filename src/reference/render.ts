import { bvh } from './bvh'
import { pinhole } from './camera'
import { Film, type Image } from './film'
import { counters, trace, type Mode } from './integrator'
import { sampleKey, uniform } from './sampler'
import type { Scene } from './scene'

export type RenderOptions = {
  width: number
  height: number
  seed: number
  mode: Mode
}
export function renderer(scene: Scene, { width, height, seed, mode }: RenderOptions) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Invalid seed')
  const film = new Film(width, height)
  const start = performance.now()
  const index = bvh(scene.faces)
  const buildMs = performance.now() - start
  const camera = pinhole(scene.data.camera, width, height)
  const stats = counters()
  const tiles: number[] = []
  const tile = 16
  for (let y = 0; y < height; y += tile) for (let x = 0; x < width; x += tile) tiles.push(y * width + x)

  // Progressive checkpoints reuse samples in the same order as a single render.
  function accumulate(spp: number, reverse = false) {
    if (!Number.isInteger(spp) || spp < 1 || spp > 0xffffffff || spp < film.counts[0])
      throw new RangeError('Expected an increasing positive sample count')
    for (const base of reverse ? [...tiles].reverse() : tiles) {
      const x0 = base % width,
        y0 = Math.floor(base / width)
      for (let y = y0; y < Math.min(height, y0 + tile); y++)
        for (let x = x0; x < Math.min(width, x0 + tile); x++) {
          const pixel = y * width + x
          for (let s = film.counts[pixel]; s < spp; s++) {
            const key = sampleKey(seed, pixel, s)
            const ray = camera(x, y, uniform(key, 0), uniform(key, 1))
            film.add(pixel, trace(scene, index, ray, key, mode, stats))
          }
        }
    }
  }

  function diagnostics() {
    const blank = (): Image => ({ width, height, rgb: new Float64Array(width * height * 3) })
    const depth = blank(),
      normal = blank(),
      material = blank()
    material.rgb.fill(-1)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const hit = index.closest(camera(x, y))
        if (!hit) continue
        const k = 3 * (y * width + x)
        depth.rgb.fill(hit.t, k, k + 3)
        normal.rgb.set(hit.face.normal, k)
        material.rgb.fill(hit.face.material, k, k + 3)
      }
    return { depth, normal, material }
  }
  return { film, stats, buildMs, accumulate, diagnostics }
}
