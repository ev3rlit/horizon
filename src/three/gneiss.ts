import { materialMap } from './material-sources'
import * as T from 'three/webgpu'
import { noise } from '../../packages/engine/src/terrain'
import { clamp, smooth } from '../../packages/engine/src/time'

// A small periodic relief field, never a colour photograph. Two families
// of faults are intersected by folded beds. Water descends on a local wall
// (positive y is up), converges between ribs and scours the softer rock.
// Store signed gradients in RG and cavity light in B, like the other slabs.
export function gneissTile(size = 512) {
  if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0)
    throw RangeError('편마암 타일 크기는 2의 거듭제곱이어야 합니다.')
  const height = new Float32Array(size * size)
  const strength = new Float32Array(height.length)
  const id = (x: number, y: number) => (x & (size - 1)) + size * (y & (size - 1))
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size
      const f = (a: number, b: number, n: number, k: number) => noise(a * n, b * n, k, n - 1) - 0.5
      const fold = f(u, v, 4, 357)
      const slip = f(u, v, 16, 358)
      const a = u + 0.042 * fold + 0.014 * slip
      const b = v + 0.086 * fold + 0.007 * f(u, v, 32, 359)
      const beds = f(a, b * 4, 8, 360) + 0.58 * f(a, b * 8, 16, 361)
      let ridge = 0,
        scale = 1
      for (const n of [8, 16, 32, 64, 128]) {
        const joint = Math.abs(f(a * 2, b, n, 381 + n))
        const cross = Math.abs(f(a - b, b, n, 511 + n))
        ridge += scale * (0.25 - Math.min(joint * 0.93, cross * 1.73))
        scale *= 0.56
      }
      const i = id(x, y)
      const offset = f(u, v, 128, 364)
      strength[i] = smooth(-0.22, 0.35, beds + offset * 0.23)
      height[i] = ridge * 11 + 2.1 * beds + 0.53 * offset + 0.8 * strength[i]
    }
  // Periodic x, warm up the incoming flow on one copy before recording the
  // next. Erosion changes the bed after a pass, never midway through a row.
  for (let pass = 0; pass < 3; pass++) {
    let row = new Float32Array(size),
      next = new Float32Array(size)
    const cut = new Float32Array(height.length)
    for (let y = 2 * size - 1; y >= 0; y--) {
      next.fill(0)
      for (let x = 0; x < size; x++) {
        const i = id(x, y)
        const water = row[x] + 1
        let lowest = height[id(x, y - 1)],
          channel = x
        for (const step of [-1, 1]) {
          const other = height[id(x + step, y - 1)] + 0.31
          if (other < lowest) {
            channel = (x + step) & (size - 1)
            lowest = other
          }
        }
        next[channel] += water * 0.936
        if (y < size) cut[i] = (1 - strength[i] * 0.63) * Math.log1p(water) * 0.173
      }
      const swap = row
      row = next
      next = swap
    }
    for (let i = 0; i < height.length; i++) height[i] -= cut[i]
  }
  const data = new Uint8Array(height.length * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = id(x, y)
      const a = height[id(x - 1, y)],
        b = height[id(x + 1, y)]
      const c = height[id(x, y - 1)],
        d = height[id(x, y + 1)]
      const shade = height[i] - (a + b + c + d) * 0.25
      data[4 * i] = Math.round(255 * clamp(0.5 + (a - b) * 0.14))
      data[4 * i + 1] = Math.round(255 * clamp(0.5 + (c - d) * 0.137))
      data[4 * i + 2] = Math.round(255 * clamp(0.421 + strength[i] * 0.07 + 0.19 * shade))
      data[4 * i + 3] = 255
    }
  return data
}

let pixels: ReturnType<typeof gneissTile> | undefined
export function gneiss() {
  pixels ??= gneissTile()
  const map = new T.DataTexture(pixels, 512, 512)
  map.name = 'gneiss'
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.needsUpdate = true
  return materialMap(map)
}
